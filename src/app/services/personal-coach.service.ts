// src/app/services/personal-coach.service.ts
import { Injectable, inject, signal } from '@angular/core';
import { TaskstickDbService } from './taskstick-db.service';
import { TaskstickStoreService } from './taskstick-store.service';
import { VoiceDiarizationService } from './voice-diarization.service';
import { StreamUnifierService, StreamIssueSolution } from './stream-unifier.service';
import {
  ADHDPostItNote,
  BoardMeta,
  BusinessStreamId,
  KbFact,
  SpeakerSegment,
  UserKnowledgeBase,
  VoiceSessionRecord
} from '../models/taskstick-graph.model';

export interface CoachConfig {
  endpoint: string;
  model: string;
  cloudFallbackUrl?: string;
  cloudApiKey?: string;
}

export interface CoachChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  model: string;
  actionsApplied?: string[];
}

export interface BoardPatchAction {
  kind: 'add_note' | 'complete_note' | 'update_checkpoint' | 'add_kb_fact';
  title?: string;
  boardKey?: string;
  speaker?: string;
  emphasis?: boolean;
  checkpoint?: string;
  category?: KbFact['category'];
}

export interface WorkspaceAnalysis {
  summary: string;
  focusRecommendation: string;
  omissions: Array<{ title: string; detail: string; targetBoardKey: string }>;
  updatedAt: number;
}

export const DEFAULT_COACH_CONFIG: CoachConfig = {
  endpoint: 'http://192.168.192.122:11434/api/chat',
  model: 'lfm3-omni:latest'
};

const COACH_CONFIG_KEY = 'taskstick_coach_config';
const PROFILE_STORAGE_KEY = 'taskstick_user_kb_profile';
const ACTION_VERB_RE = /\b(faire|acheter|appeler|envoyer|payer|vérifier|verifier|préparer|preparer|ranger|réserver|reserver|coder|tester|corriger|finir|contacter|nettoyer|reprendre|déposer|deposer|aller|prendre|planifier|noter|call|buy|send|pay|check|fix|build|email)\b/i;

/** Deterministic FNV-1a 64-bit hash (matches Markdown-publisher coach.rs) */
export function fnv1aHash(str: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < str.length; i++) {
    hash ^= BigInt(str.charCodeAt(i));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}

@Injectable({ providedIn: 'root' })
export class PersonalCoachService {
  private db = inject(TaskstickDbService);
  private store = inject(TaskstickStoreService);
  private voice = inject(VoiceDiarizationService);
  private streamUnifier = inject(StreamUnifierService);

  readonly config = signal<CoachConfig>(this.loadConfig());
  readonly messages = signal<CoachChatMessage[]>([]);
  readonly isThinking = signal<boolean>(false);
  readonly lastAnalysis = signal<WorkspaceAnalysis | null>(null);
  readonly lastIssueSolution = signal<(StreamIssueSolution & { noteId: string; noteTitle: string }) | null>(null);
  readonly activeDrivingStream = signal<BusinessStreamId | 'all'>('all');
  readonly userKb = signal<UserKnowledgeBase>({
    profile: this.loadProfile(),
    facts: []
  });
  readonly savedSessions = signal<VoiceSessionRecord[]>([]);

  private boardSummaryCache = new Map<string, string>();

  constructor() {
    this.loadUserKb().catch(() => {});
    this.loadVoiceSessions().catch(() => {});
  }

  private loadConfig(): CoachConfig {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_COACH_CONFIG };
    try {
      const raw = localStorage.getItem(COACH_CONFIG_KEY);
      return raw ? { ...DEFAULT_COACH_CONFIG, ...JSON.parse(raw) } : { ...DEFAULT_COACH_CONFIG };
    } catch {
      return { ...DEFAULT_COACH_CONFIG };
    }
  }

  updateConfig(patch: Partial<CoachConfig>): void {
    const next = { ...this.config(), ...patch };
    this.config.set(next);
    if (typeof localStorage !== 'undefined') {
      try { localStorage.setItem(COACH_CONFIG_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    }
  }

  private loadProfile(): UserKnowledgeBase['profile'] {
    const def: UserKnowledgeBase['profile'] = { role: '', tonePreferences: [], languages: ['FR', 'EN'] };
    if (typeof localStorage === 'undefined') return def;
    try {
      const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
      return raw ? { ...def, ...JSON.parse(raw) } : def;
    } catch {
      return def;
    }
  }

  // --- USER KNOWLEDGE BASE (user_kb.json compatible with Markdown-publisher) ---

  async loadUserKb(): Promise<void> {
    const facts = await (this.db.userKb?.toArray() ?? Promise.resolve([]));
    this.userKb.set({ profile: this.loadProfile(), facts });
  }

  async loadVoiceSessions(): Promise<void> {
    const list = await (this.db.voiceSessions?.toArray() ?? Promise.resolve([]));
    this.savedSessions.set(list.sort((a, b) => b.createdAt - a.createdAt));
  }

  async addKbFact(category: KbFact['category'], content: string, sourceDoc = 'Coach'): Promise<void> {
    const trimmed = content.trim();
    if (!trimmed) return;
    const current = this.userKb();
    if (current.facts.some(f => f.content.toLowerCase() === trimmed.toLowerCase())) return;

    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const fact: KbFact = {
      id: `kb-${fnv1aHash(`${category}-${trimmed}-${now}`)}`,
      category,
      content: trimmed,
      sourceDoc,
      updatedAt: now
    };
    await this.db.userKb?.put(fact);
    this.userKb.set({ ...current, facts: [fact, ...current.facts] });
  }

  async deleteKbFact(id: string): Promise<void> {
    await this.db.userKb?.delete(id);
    this.userKb.update(kb => ({ ...kb, facts: kb.facts.filter(f => f.id !== id) }));
  }

  updateKbProfile(role: string, tone: string): void {
    const profile: UserKnowledgeBase['profile'] = {
      role: role.trim(),
      tonePreferences: tone.split(',').map(s => s.trim()).filter(Boolean),
      languages: this.userKb().profile.languages
    };
    if (typeof localStorage !== 'undefined') {
      try { localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile)); } catch { /* ignore */ }
    }
    this.userKb.update(kb => ({ ...kb, profile }));
  }

  formatKbPromptBlock(): string {
    const kb = this.userKb();
    if (!kb.profile.role && kb.facts.length === 0) return '';
    const lines = ['USER_KNOWLEDGE_BASE:'];
    if (kb.profile.role) lines.push(`- Role: ${kb.profile.role}`);
    if (kb.profile.tonePreferences.length) lines.push(`- Tone: ${kb.profile.tonePreferences.join(', ')}`);
    for (const f of kb.facts.slice(0, 20)) {
      lines.push(`- [${f.category}] ${f.content} (src: ${f.sourceDoc})`);
    }
    return lines.join('\n');
  }

  exportUserKbJson(): string {
    const kb = this.userKb();
    // Matches Markdown-publisher user_kb.json schema verbatim
    return JSON.stringify({
      profile: {
        role: kb.profile.role,
        tone_preferences: kb.profile.tonePreferences,
        languages: kb.profile.languages
      },
      facts: kb.facts.map(f => ({
        id: f.id,
        category: f.category,
        content: f.content,
        source_doc: f.sourceDoc,
        updated_at: f.updatedAt
      }))
    }, null, 2);
  }

  async importUserKbJson(rawJson: string): Promise<number> {
    const parsed = JSON.parse(rawJson);
    const role = parsed?.profile?.role || '';
    const tones = Array.isArray(parsed?.profile?.tone_preferences)
      ? parsed.profile.tone_preferences.join(', ')
      : (parsed?.profile?.tonePreferences || []).join(', ');
    if (role || tones) this.updateKbProfile(role, tones);

    const facts: any[] = Array.isArray(parsed?.facts) ? parsed.facts : [];
    let added = 0;
    for (const f of facts) {
      if (!f?.content) continue;
      const fact: KbFact = {
        id: f.id || `kb-${fnv1aHash(String(f.content))}`,
        category: (['admin', 'project', 'home', 'style', 'contact'].includes(f.category) ? f.category : 'admin'),
        content: String(f.content),
        sourceDoc: String(f.source_doc || f.sourceDoc || 'user_kb.json'),
        updatedAt: String(f.updated_at || f.updatedAt || new Date().toISOString())
      };
      await this.db.userKb?.put(fact);
      added++;
    }
    await this.loadUserKb();
    return added;
  }

  // --- FNV-1a CACHED MULTI-BOARD WORKSPACE_CONTEXT ---

  async buildWorkspaceContext(): Promise<string> {
    const { boards, notes } = await this.store.fetchAllWorkspaceGraph();
    const byBoard = new Map<string, ADHDPostItNote[]>();
    for (const n of notes) {
      const k = n.zoneId || 'unknown';
      if (!byBoard.has(k)) byBoard.set(k, []);
      byBoard.get(k)!.push(n);
    }

    const lines: string[] = ['WORKSPACE_CONTEXT:'];
    const boardMetaMap = new Map<string, BoardMeta>(boards.map(b => [b.id, b]));

    for (const [boardKey, bNotes] of Array.from(byBoard.entries()).slice(0, 6)) {
      const sig = fnv1aHash(bNotes.map(n => `${n.id}:${n.title}:${n.status}:${n.updatedAt}`).join('|'));
      let summary = this.boardSummaryCache.get(sig);
      if (!summary) {
        const meta = boardMetaMap.get(boardKey);
        const label = meta ? `${meta.icon} ${meta.title}` : boardKey;
        const open = bNotes.filter(n => this.store.isNoteOpen(n));
        const blocked = open.filter(n => n.isBlocked || n.status === 'blocked');
        const sample = open.slice(0, 4).map(n => n.title).join('; ');
        summary = `- [${label}] ${open.length} ouvertes, ${blocked.length} bloquées. Top: ${sample || 'aucune'}`;
        this.boardSummaryCache.set(sig, summary);
      }
      lines.push(summary);
    }
    return lines.join('\n');
  }

  // --- HOLISTIC WORKSPACE ANALYSIS ---

  async analyzeWorkspace(): Promise<WorkspaceAnalysis> {
    const notes = this.store.notes();
    const open = notes.filter(n => this.store.isNoteOpen(n) && !this.store.isThemaNote(n));
    const blocked = this.store.blockedNotes();
    const rollovers = notes.filter(n => (n.rolloverCount || 0) >= 2);
    const top = this.store.topStartingPoint();

    const omissions: WorkspaceAnalysis['omissions'] = [];
    if (blocked.length > 0) {
      omissions.push({
        title: `Débloquer : ${blocked[0].title}`,
        detail: `${blocked.length} tâche(s) bloquée(s) sur le tableau actif.`,
        targetBoardKey: this.store.selectedDateKey()
      });
    }
    if (rollovers.length > 0) {
      omissions.push({
        title: `Découper : ${rollovers[0].title}`,
        detail: `Reportée ${rollovers[0].rolloverCount}x — trop grosse ou ambiguë.`,
        targetBoardKey: this.store.selectedDateKey()
      });
    }
    if (open.some(n => !n.estimatedMinutes)) {
      omissions.push({
        title: 'Estimer durées manquantes',
        detail: 'Certaines actions ouvertes n’ont pas de temps estimé.',
        targetBoardKey: this.store.selectedDateKey()
      });
    }

    const analysis: WorkspaceAnalysis = {
      summary: `${open.length} action(s) ouverte(s), ${blocked.length} bloquée(s), ${rollovers.length} report(s) récurrent(s).`,
      focusRecommendation: top ? `Prochaine étape à plus fort levier : "${top.title}" (${top.estimatedMinutes || 15}m)` : 'Toutes les tâches concrètes sont terminées !',
      omissions,
      updatedAt: Date.now()
    };

    this.lastAnalysis.set(analysis);
    return analysis;
  }

  /**
   * Diagnoses and solves a daily business stream blocker on a specific task (offline-first + optional Ollama),
   * updates ramCheckpoint, optionally creates the linked micro-action, and reads the solution aloud for driving.
   */
  async solveTaskIssue(
    note: ADHDPostItNote,
    spawnNextSubtask = false
  ): Promise<StreamIssueSolution & { noteId: string; noteTitle: string }> {
    const upstream = this.store.getChainActionAncestors(note.id);
    const downstream = this.store.getChainActionDescendants(note.id);
    const baseSolution = this.streamUnifier.generateStreamIssueResolution(note, upstream, downstream);

    // Optional concise Ollama enhancement if reachable
    const llmPrompt = `Flux métier: ${baseSolution.stream.label}. Tâche: "${note.title}". Détails: "${note.content || ''}". Prérequis: "${upstream.map(u => u.title).join(', ')}". Donne 3 micro-actions ultra-concrètes (1 ligne chacune, <= 12 mots) pour débloquer ce dossier.`;
    const llmText = await this.callCoachLlm(
      'Tu es un copilote exécutif concis pour conducteur en voiture. Réponds en 3 lignes commençant par "- " sans intro.',
      llmPrompt
    );
    if (llmText) {
      const parsedSteps = llmText
        .split('\n')
        .map(l => l.replace(/^[-*•\d.)\s]+/, '').trim())
        .filter(l => l.length > 6)
        .slice(0, 3);
      if (parsedSteps.length >= 2) {
        baseSolution.steps = parsedSteps;
        baseSolution.nextMicroAction = parsedSteps[0];
        baseSolution.spokenScript = `${baseSolution.stream.label}. Plan en ${parsedSteps.length} étapes : ${parsedSteps.map((s, i) => `${i + 1}, ${s}`).join('. ')}.`;
      }
    }

    await this.store.updateNote(note.id, {
      ramCheckpoint: baseSolution.nextMicroAction
    });

    if (spawnNextSubtask) {
      const created = await this.store.addNote({
        title: baseSolution.nextMicroAction,
        zoneId: note.zoneId || this.store.selectedDateKey(),
        color: baseSolution.stream.color,
        businessStream: baseSolution.stream.id,
        tags: [`stream-${baseSolution.stream.id}`, 'sous-tâche', 'coach'],
        lineageOriginId: note.lineageOriginId || note.id,
        cognitiveLoad: 'low',
        estimatedMinutes: 10,
        position: { x: note.position.x + 250, y: note.position.y + 40 }
      });
      await this.store.addEdge(note.id, created.id, 'depends_on');
    }

    const enriched = { ...baseSolution, noteId: note.id, noteTitle: note.title };
    this.lastIssueSolution.set(enriched);

    if (this.voice.config().autoSpeakReplies) {
      this.voice.speakMarkdown(enriched.spokenScript).catch(() => {});
    }

    return enriched;
  }

  // --- INTERACTIVE CONVERSATIONAL DIALOG & VOICE COMMANDS ---

  async sendMessage(
    userText: string,
    targetBoardKey?: string,
    focusedNote?: ADHDPostItNote | null
  ): Promise<CoachChatMessage> {
    const clean = userText.trim();
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userMsg: CoachChatMessage = {
      id: `m-u-${Date.now()}`,
      role: 'user',
      content: clean,
      timestamp: timeStr,
      model: 'user'
    };
    this.messages.update(list => [...list, userMsg]);
    this.isThinking.set(true);

    const actionsApplied: string[] = [];
    let reply = '';
    let modelUsed = this.config().model;

    // 1. Check fast direct voice/road intents so offline driving commute works instantaneously
    const lower = clean.toLowerCase();
    const targetKey = targetBoardKey || this.store.selectedDateKey();
    const activeTask = focusedNote || this.store.topStartingPoint();

    if (/^(unifie|consolide|fusionne tout)/i.test(lower)) {
      const report = await this.store.unifyAllHistoricalBoardsIntoMaster();
      actionsApplied.push(`🌐 Unifié ${report.canonicalNoteCount} tâches`);
      reply = `Tableau Maître unifié : ${report.canonicalNoteCount} tâches uniques, ${report.duplicatesMerged} doublons fusionnés et ${report.inferredFiliations} filiations reliées.`;
      modelUsed = 'local-intent';
    } else if (/^(filtre|flux|stream)\s+/i.test(lower)) {
      if (lower.includes('admin') || lower.includes('jurid')) this.activeDrivingStream.set('legal_admin');
      else if (lower.includes('job') || lower.includes('carri')) this.activeDrivingStream.set('career_jobs');
      else if (lower.includes('tech') || lower.includes('code') || lower.includes('projet')) this.activeDrivingStream.set('tech_projects');
      else if (lower.includes('maison') || lower.includes('home')) this.activeDrivingStream.set('home_maintenance');
      else if (lower.includes('route') || lower.includes('course')) this.activeDrivingStream.set('road_errands');
      else this.activeDrivingStream.set('all');
      const s = this.activeDrivingStream();
      const label = s === 'all' ? 'Tous les flux' : this.streamUnifier.getStreamMeta(s).label;
      reply = `Filtre conduite activé sur : ${label}.`;
      modelUsed = 'local-intent';
    } else if (/^(checkpoint|point d'étape|avancement|j'en suis)\b/i.test(lower)) {
      const cpText = clean.replace(/^(checkpoint|point d'étape|avancement|j'en suis)\s*:?\s*/i, '').trim();
      if (activeTask && cpText) {
        await this.store.updateNote(activeTask.id, { ramCheckpoint: cpText });
        actionsApplied.push(`📌 Checkpoint sur "${activeTask.title}"`);
        reply = `Checkpoint enregistré sur « ${activeTask.title} » : ${cpText}.`;
      } else {
        reply = `Précisez le texte du checkpoint ou sélectionnez une tâche active.`;
      }
      modelUsed = 'local-intent';
    } else if (/^(d[ée]bloque|r[ée]sous|r[ée]soudre|aide|comment faire|bloque|bloqu[ée])/i.test(lower)) {
      if (activeTask) {
        const sol = await this.solveTaskIssue(activeTask, false);
        actionsApplied.push(`🛠️ Plan déblocage "${activeTask.title}"`);
        reply = sol.spokenScript;
        modelUsed = 'stream-solver';
      } else {
        reply = `Aucune tâche active sélectionnée à débloquer.`;
        modelUsed = 'local-intent';
      }
    } else if (/^(ajoute|ajouter|note|rappelle|add|cr[ée]e)\b/i.test(lower)) {
      const taskTitle = clean.replace(/^(ajoute|ajouter|note|rappelle[- ]moi de|add|cr[ée]e)\s+(une tâche|tâche|la tâche|:)?\s*/i, '').trim();
      if (taskTitle) {
        const res = await this.store.addSmartTaskWithLineage({
          title: taskTitle,
          boardKey: targetKey,
          speakerTag: 'Moi'
        });
        if (res.wasDuplicateMerged) {
          actionsApplied.push(`🔗 Doublon enrichi "${res.note.title}"`);
          reply = `Tâche déjà existante dans ${res.stream.label} : j'ai mis à jour « ${res.note.title} ».`;
        } else if (res.linkedTo) {
          actionsApplied.push(`+ "${res.note.title}" → lié à "${res.linkedTo.title}"`);
          reply = `Ajouté dans ${res.stream.label} et relié en suite logique de « ${res.linkedTo.title} ».`;
        } else {
          actionsApplied.push(`+ [${res.stream.shortLabel}] "${res.note.title}"`);
          reply = `Noté dans le flux ${res.stream.label} : « ${res.note.title} ».`;
        }
        modelUsed = 'smart-lineage';
      }
    } else if (/^(termin[ée]|fini|valide|done|complete)/i.test(lower)) {
      if (activeTask) {
        await this.store.updateNote(activeTask.id, { status: 'done_check', completedAt: Date.now() });
        actionsApplied.push(`✓ Terminé "${activeTask.title}"`);
        const next = this.store.topStartingPoint();
        reply = next
          ? `Bravo ! « ${activeTask.title} » est validé. Prochaine priorité : « ${next.title} ».`
          : `Bravo ! « ${activeTask.title} » est validé. Plus aucune action prioritaire ouverte !`;
        modelUsed = 'local-intent';
      } else {
        reply = `Aucune tâche ouverte à valider pour l'instant.`;
        modelUsed = 'local-intent';
      }
    } else if (/brief|priorit|quoi faire|prochaine|next/i.test(lower)) {
      const openCount = this.store.rootActionableNotes().length;
      if (activeTask) {
        const stream = this.streamUnifier.getStreamMeta(
          activeTask.businessStream || this.streamUnifier.categorizeStream(activeTask.title, activeTask.content, activeTask.tags).id
        );
        const cp = activeTask.ramCheckpoint ? ` Dernier checkpoint : ${activeTask.ramCheckpoint}.` : '';
        reply = `Flux ${stream.label}, ${openCount} actions prêtes. Priorité : « ${activeTask.title} » (${activeTask.estimatedMinutes || 15} minutes).${cp}`;
      } else {
        reply = `Tout est calme : aucune action prioritaire ouverte sur ce tableau.`;
      }
      modelUsed = 'local-intent';
    } else {
      // 2. Query remote Ollama / Coach endpoint with WORKSPACE_CONTEXT + USER_KNOWLEDGE_BASE
      const wsCtx = await this.buildWorkspaceContext();
      const kbCtx = this.formatKbPromptBlock();
      const taskCtx = activeTask ? `\nACTIVE_DRIVING_TASK: "${activeTask.title}" (checkpoint: "${activeTask.ramCheckpoint || 'aucun'}")` : '';
      const systemPrompt = `Tu es le copilote exécutif et AI-Coach TDAH de Taskstick en voiture (réponses vocales très concises, 2-3 phrases max en français, orientées résolution concrète des flux métier).\n${wsCtx}\n${kbCtx}${taskCtx}`;
      const llmText = await this.callCoachLlm(systemPrompt, clean);

      if (llmText) {
        reply = llmText;
      } else if (activeTask) {
        const sol = this.streamUnifier.generateStreamIssueResolution(activeTask);
        reply = `[Copilote hors-ligne] ${sol.spokenScript}`;
        modelUsed = 'offline-stream-solver';
      } else {
        const analysis = await this.analyzeWorkspace();
        reply = `[Mode hors-ligne] ${analysis.summary} ${analysis.focusRecommendation}`;
        modelUsed = 'offline-fallback';
      }
    }

    const assistantMsg: CoachChatMessage = {
      id: `m-a-${Date.now()}`,
      role: 'assistant',
      content: reply,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      model: modelUsed,
      actionsApplied
    };
    this.messages.update(list => [...list, assistantMsg]);
    this.isThinking.set(false);

    if (this.voice.config().autoSpeakReplies && modelUsed !== 'stream-solver') {
      this.voice.speakMarkdown(reply).catch(() => {});
    }

    return assistantMsg;
  }

  private async callCoachLlm(systemPrompt: string, userPrompt: string): Promise<string | null> {
    const cfg = this.config();
    const candidates = [cfg.endpoint, 'http://127.0.0.1:11434/api/chat'];
    for (const url of candidates) {
      if (!url) continue;
      try {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 5500);
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: cfg.model,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt }
            ],
            stream: false,
            options: { temperature: 0.3, num_predict: 250 }
          }),
          signal: controller.signal
        });
        clearTimeout(t);
        if (res.ok) {
          const data = await res.json();
          const text = data?.message?.content;
          if (text && String(text).trim()) return String(text).trim();
        }
      } catch {
        // try next node
      }
    }
    return null;
  }

  // --- DIARIZED SESSION CONSOLIDATION (Handover Humain vs Spec Agent IA) ---

  consolidateSessionOffline(
    segments: SpeakerSegment[],
    targetBoardKey: string,
    targetProfile: 'human_handover' | 'ai_agent',
    title = 'Session Vocale Diarisée'
  ): { markdown: string; patches: BoardPatchAction[] } {
    const dateIso = new Date().toISOString();
    const speakers = Array.from(new Set(segments.map(s => s.speaker)));
    const patches: BoardPatchAction[] = [];

    for (const seg of segments) {
      if (ACTION_VERB_RE.test(seg.transcript) || seg.emphasis) {
        patches.push({
          kind: 'add_note',
          title: seg.transcript.length > 90 ? seg.transcript.slice(0, 87) + '…' : seg.transcript,
          boardKey: targetBoardKey,
          speaker: seg.speaker,
          emphasis: seg.emphasis
        });
      }
    }

    const mdLines: string[] = [
      '---',
      `title: "${title}"`,
      `profile: "${targetProfile}"`,
      `board: "${targetBoardKey}"`,
      `speakers: [${speakers.map(s => `"${s}"`).join(', ')}]`,
      `created_at: "${dateIso}"`,
      '---',
      '',
      `# ${title}`,
      ''
    ];

    if (targetProfile === 'ai_agent') {
      mdLines.push('## Objective & Constraints');
      mdLines.push('- Target Board: `' + targetBoardKey + '`');
      mdLines.push('- Profile: Structured Agent Instructions');
      mdLines.push('');
      mdLines.push('## Extracted Actions (Typed)');
      patches.forEach((p, idx) => {
        mdLines.push(`${idx + 1}. **[${p.speaker || 'Moi'}]** ${p.title}${p.emphasis ? ' *(PRIORITY)*' : ''}`);
      });
    } else {
      mdLines.push('## Synthèse & Points Critiques');
      const critical = segments.filter(s => s.emphasis);
      if (critical.length > 0) {
        for (const c of critical) {
          mdLines.push(`> [!IMPORTANT] **${c.speaker}** : ${c.transcript}`);
        }
      } else {
        mdLines.push(`Session enregistrée avec ${segments.length} tour(s) de parole (${speakers.join(', ')}).`);
      }
      mdLines.push('');
      mdLines.push('## Actions À Réaliser');
      if (patches.length === 0) {
        mdLines.push('- [ ] Aucune action impérative détectée automatiquement.');
      } else {
        for (const p of patches) {
          mdLines.push(`- [ ] **${p.speaker || 'Moi'}** : ${p.title}`);
        }
      }
    }

    mdLines.push('');
    mdLines.push('## Transcription Diarisée');
    for (const s of segments) {
      const pitchTxt = s.pitchHz ? ` (${s.pitchHz}Hz)` : '';
      const flag = s.emphasis ? ' ⚡' : '';
      mdLines.push(`- **${s.speaker}**${pitchTxt}${flag} : ${s.transcript}`);
    }

    return { markdown: mdLines.join('\n'), patches };
  }

  async consolidateAndApplyToBoard(
    segments: SpeakerSegment[],
    targetBoardKey: string,
    targetProfile: 'human_handover' | 'ai_agent',
    title = 'Note Vocale Route'
  ): Promise<{ session: VoiceSessionRecord; createdCount: number }> {
    const { markdown, patches } = this.consolidateSessionOffline(segments, targetBoardKey, targetProfile, title);

    let createdCount = 0;
    for (const patch of patches) {
      if (patch.kind === 'add_note' && patch.title) {
        await this.store.addSmartTaskWithLineage({
          title: patch.title,
          boardKey: targetBoardKey,
          speakerTag: patch.speaker,
          emphasis: patch.emphasis
        });
        createdCount++;
      }
    }

    const session: VoiceSessionRecord = {
      id: `vs-${Date.now()}`,
      boardId: targetBoardKey,
      title,
      createdAt: Date.now(),
      segments: [...segments],
      consolidatedMarkdown: markdown,
      needsDeepReconsolidation: true
    };
    await this.db.voiceSessions?.put(session);
    this.savedSessions.update(list => [session, ...list]);
    return { session, createdCount };
  }
}
