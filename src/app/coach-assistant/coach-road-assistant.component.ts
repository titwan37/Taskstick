// src/app/coach-assistant/coach-road-assistant.component.ts
import { Component, Input, OnInit, inject, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TaskstickStoreService, MASTER_BOARD_ID } from '../services/taskstick-store.service';
import { VoiceDiarizationService } from '../services/voice-diarization.service';
import { PersonalCoachService } from '../services/personal-coach.service';
import { BUSINESS_STREAMS } from '../services/stream-unifier.service';
import { ADHDPostItNote, BusinessStreamId, KbFact } from '../models/taskstick-graph.model';

@Component({
  selector: 'app-coach-road-assistant',
  standalone: true,
  imports: [CommonModule, FormsModule],
  styleUrl: './coach-road-assistant.css',
  template: `
    <div class="coach-root" [class.dark]="dark">
      <div class="sub-tabs">
        <button type="button" class="sub-tab" [class.active]="mode === 'road'" (click)="mode = 'road'">
          🚗 Mode Route
        </button>
        <button type="button" class="sub-tab" [class.active]="mode === 'diarize'" (click)="mode = 'diarize'">
          🎙️ Diarisation ({{ voice.segments().length }})
        </button>
        <button type="button" class="sub-tab" [class.active]="mode === 'coach'" (click)="openCoachTab()">
          🧠 Coach & KB
        </button>
      </div>

      <div class="coach-body">
        <!-- TARGET BOARD & QUICK UNIFY BAR -->
        <div class="pill-row">
          <span style="font-size:11px; color:#94a3b8; font-weight:700;">Tableau :</span>
          <button
            *ngFor="let b of store.persistentBoards()"
            type="button"
            class="pill-btn"
            [class.active]="store.selectedDateKey() === b.id"
            (click)="switchDrivingBoard(b.id)">
            {{ b.icon }} {{ b.title }}
          </button>
          <button
            *ngIf="store.fragmentedDailyBoardsCount() > 0"
            type="button"
            class="pill-btn warn"
            (click)="unifyBoardsHandsFree()">
            🌐 Unifier ({{ store.fragmentedDailyBoardsCount() }} j.)
          </button>
        </div>

        <!-- TAB 1: HANDS-FREE DRIVING BUSINESS-STREAM COPILOT -->
        <ng-container *ngIf="mode === 'road'">
          <button
            type="button"
            class="hud-mic-btn"
            [class.recording]="voice.isRecording()"
            (click)="toggleRoadVoice()">
            <span>{{ voice.isRecording() ? '🔴 ÉCOUTE ACTIVE — TAP POUR STOP' : '🎙️ PARLER AU COPILOTE ROUTE' }}</span>
            <span style="font-size:11px; font-weight:700; opacity:.88;">
              « Ajoute… » · « Débloque » · « Checkpoint… » · « Terminé »
            </span>
          </button>

          <div class="level-bar">
            <div class="level-fill" [style.width.%]="voice.audioLevel() * 100"></div>
          </div>

          <!-- BUSINESS STREAM FILTER PILLS FOR DRIVING -->
          <div class="pill-row">
            <button
              type="button"
              class="pill-btn"
              [class.active]="coach.activeDrivingStream() === 'all'"
              (click)="selectDrivingStream('all')">
              🌐 Tous ({{ allOpenActionable().length }})
            </button>
            <ng-container *ngFor="let s of streams">
              <button
                *ngIf="countForStream(s.id) > 0 || coach.activeDrivingStream() === s.id"
                type="button"
                class="pill-btn"
                [class.active]="coach.activeDrivingStream() === s.id"
                (click)="selectDrivingStream(s.id)">
                {{ s.icon }} {{ s.shortLabel }} ({{ countForStream(s.id) }})
              </button>
            </ng-container>
          </div>

          <!-- DRIVING QUEUE SPOTLIGHT & PROBLEM SOLVER -->
          <div class="spotlight-box">
            <div class="spotlight-top">
              <span style="font-size:11px; font-weight:800; color:#ffb066;">
                {{ currentStreamLabel() }}
              </span>
              <span style="font-size:11px; color:#cbd5e1;" *ngIf="drivingQueue().length > 0">
                File : {{ safeQueueIdx() + 1 }} / {{ drivingQueue().length }}
              </span>
            </div>

            <div class="spotlight-title">
              {{ currentDrivingTask()?.title || 'Aucune action ouverte dans ce flux 🎉' }}
            </div>

            <div class="lineage-hint" *ngIf="currentDrivingTask() as task">
              <div *ngIf="getLineageSummary(task) as lin">{{ lin }}</div>
              <div *ngIf="task.ramCheckpoint" style="color:#6ee7b7; margin-top:3px;">
                📌 Checkpoint : {{ task.ramCheckpoint }}
              </div>
            </div>

            <div class="drive-grid" *ngIf="currentDrivingTask() as task">
              <button type="button" class="pill-btn active drive-btn" (click)="readCurrentTaskAloud(task)">
                🔊 Écouter Brief
              </button>
              <button type="button" class="pill-btn solve drive-btn" (click)="solveCurrentBlocker(task, false)">
                🛠️ Débloquer Flux
              </button>
              <button type="button" class="pill-btn drive-btn" (click)="stepQueue(1)">
                ⏭️ Passer ({{ drivingQueue().length }})
              </button>
              <button type="button" class="pill-btn ok drive-btn" (click)="completeTopTask(task.id)">
                ✓ Terminé → Suiv.
              </button>
            </div>

            <button
              type="button"
              class="pill-btn warn"
              *ngIf="voice.isSpeaking()"
              (click)="voice.stopSpeaking()">
              ⏹️ Stop Lecture Vocale
            </button>
          </div>

          <!-- ACTIVE 3-STEP BUSINESS STREAM SOLUTION CARD -->
          <div class="solution-box" *ngIf="coach.lastIssueSolution() as sol">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <strong style="color:#c4b5fd;">🛠️ Plan de Déblocage — {{ sol.stream.icon }} {{ sol.noteTitle }}</strong>
              <button type="button" class="pill-btn" style="min-height:28px; padding:3px 8px;" (click)="coach.lastIssueSolution.set(null)">✕</button>
            </div>
            <div style="font-size:12px; color:#cbd5e1;">{{ sol.diagnosis }}</div>
            <div *ngFor="let st of sol.steps; let idx = index" class="solution-step">
              <strong>{{ idx + 1 }}.</strong> {{ st }}
            </div>
            <div class="pill-row">
              <button
                *ngIf="currentDrivingTask() as task"
                type="button"
                class="pill-btn ok"
                (click)="solveCurrentBlocker(task, true)">
                ➕ Ajouter le 1er micro-pas lié au Mur
              </button>
              <button type="button" class="pill-btn" (click)="voice.speakMarkdown(sol.spokenScript)">
                🔊 Relire
              </button>
            </div>
          </div>

          <div class="panel-card">
            <div class="input-row">
              <input
                type="text"
                class="txt-input"
                [(ngModel)]="quickCommand"
                (keydown.enter)="sendQuickRoadCommand()"
                placeholder='Ex: "Ajoute relancer Mr Groth", "Débloque", "Checkpoint: rappel jeudi"...' />
              <button type="button" class="pill-btn active" (click)="sendQuickRoadCommand()">Envoyer</button>
            </div>

            <div *ngIf="lastAssistantReply()" style="padding:10px; border-radius:8px; background:#0f172a; border-left:3px solid #ff7700; font-size:14px;">
              <strong>Copilote :</strong> {{ lastAssistantReply() }}
            </div>
          </div>
        </ng-container>

        <!-- TAB 2: DIARIZATION & HANDOFF NOTES -->
        <ng-container *ngIf="mode === 'diarize'">
          <div class="panel-card">
            <div class="pill-row" style="justify-content:space-between;">
              <div class="pill-row">
                <button
                  type="button"
                  class="pill-btn"
                  [class.warn]="voice.isRecording()"
                  (click)="toggleDiarizeRecording()">
                  {{ voice.isRecording() ? '⏹️ Stop Session' : '🎙️ Démarrer Diarisation' }}
                </button>
                <button type="button" class="pill-btn" (click)="voice.clearSegments()" *ngIf="voice.segments().length > 0">
                  Vider
                </button>
              </div>
              <span style="font-size:11px; color:#94a3b8;">
                {{ voice.lastPitchHz() ? 'F0: ' + voice.lastPitchHz() + 'Hz' : voice.activeNodeUsed() }}
              </span>
            </div>

            <div class="pill-row">
              <span style="font-size:11px; color:#94a3b8;">Locuteur actif :</span>
              <button
                *ngFor="let sp of voice.speakerRoster()"
                type="button"
                class="pill-btn"
                [class.active]="voice.activeSpeakerLabel() === sp"
                (click)="voice.activeSpeakerLabel.set(sp)">
                👤 {{ sp }}
              </button>
              <button type="button" class="pill-btn" (click)="promptNewSpeaker()">+ Locuteur</button>
            </div>

            <div class="input-row">
              <input
                type="text"
                class="txt-input"
                [(ngModel)]="manualTurnText"
                (keydown.enter)="addManualTurn()"
                placeholder="Ajouter un tour de parole manuel..." />
              <button type="button" class="pill-btn active" (click)="addManualTurn()">+ Tour</button>
            </div>

            <div class="seg-list">
              <div *ngFor="let seg of voice.segments()" class="seg-item" [class.emphasis]="seg.emphasis">
                <div class="seg-meta">
                  {{ seg.speaker }} {{ seg.pitchHz ? '· ' + seg.pitchHz + 'Hz' : '' }} {{ seg.emphasis ? '· ⚡ CRITIQUE' : '' }}
                </div>
                <div>{{ seg.transcript }}</div>
              </div>
              <div *ngIf="voice.segments().length === 0" style="font-size:12px; color:#94a3b8; text-align:center; padding:14px;">
                Démarrez l'enregistrement ou saisissez des tours de parole pour consolider vos notes avec filiation automatique.
              </div>
            </div>

            <div class="pill-row">
              <select class="txt-input" style="max-width:210px;" [(ngModel)]="exportProfile">
                <option value="human_handover">🤝 Handover Humain</option>
                <option value="ai_agent">🤖 Spec Agent IA</option>
              </select>
              <button
                type="button"
                class="pill-btn active"
                [disabled]="voice.segments().length === 0"
                (click)="consolidateSession()">
                ⚡ Consolider & Classer par Flux
              </button>
            </div>
            <div *ngIf="consolidationNotice" style="font-size:12px; color:#6ee7b7;">{{ consolidationNotice }}</div>
          </div>

          <div class="panel-card" *ngIf="consolidatedMarkdown">
            <div class="pill-row" style="justify-content:space-between;">
              <strong>Aperçu Handoff Markdown</strong>
              <div class="pill-row">
                <button type="button" class="pill-btn" (click)="copyMarkdown()">📋 Copier</button>
                <button type="button" class="pill-btn ok" (click)="downloadMarkdown()">📥 .MD</button>
              </div>
            </div>
            <div class="md-preview">{{ consolidatedMarkdown }}</div>
          </div>
        </ng-container>

        <!-- TAB 3: COACH, ANALYSIS, USER KB & SETTINGS -->
        <ng-container *ngIf="mode === 'coach'">
          <div class="panel-card" *ngIf="coach.lastAnalysis() as an">
            <div style="font-weight:800; color:#ffb066;">📊 Analyse Holistique Multi-Tableaux</div>
            <div style="font-size:13px;">{{ an.summary }}</div>
            <div style="font-size:12px; color:#a7f3d0;">{{ an.focusRecommendation }}</div>
            <div *ngFor="let om of an.omissions" class="kb-row">
              <span><strong>{{ om.title }}</strong> — {{ om.detail }}</span>
              <button type="button" class="pill-btn active" (click)="createNoteFromOmission(om.title)">+ Mur</button>
            </div>
          </div>

          <div class="panel-card">
            <strong>💬 Discussion avec le Coach</strong>
            <div class="chat-feed">
              <div *ngFor="let m of coach.messages()" class="chat-msg" [class]="m.role">
                <div>{{ m.content }}</div>
                <div style="font-size:9px; opacity:.7; margin-top:3px;">{{ m.timestamp }} · {{ m.model }}</div>
              </div>
            </div>
            <div class="input-row">
              <input
                type="text"
                class="txt-input"
                [(ngModel)]="chatDraft"
                (keydown.enter)="sendCoachChat()"
                placeholder="Demandez une synthèse, un déblocage, ou un ajout..." />
              <button type="button" class="pill-btn active" [disabled]="coach.isThinking()" (click)="sendCoachChat()">
                {{ coach.isThinking() ? '…' : 'Envoyer' }}
              </button>
            </div>
          </div>

          <div class="panel-card">
            <div class="pill-row" style="justify-content:space-between;">
              <strong>🧠 Mémoire Utilisateur (user_kb.json)</strong>
              <div class="pill-row">
                <button type="button" class="pill-btn" (click)="exportKb()">📤 Exporter</button>
                <button type="button" class="pill-btn" (click)="importKb()">📥 Importer</button>
              </div>
            </div>
            <div class="input-row">
              <select class="txt-input" style="max-width:120px;" [(ngModel)]="newFactCategory">
                <option value="home">Maison</option>
                <option value="admin">Admin</option>
                <option value="project">Projet</option>
                <option value="contact">Contact</option>
                <option value="style">Style</option>
              </select>
              <input
                type="text"
                class="txt-input"
                [(ngModel)]="newFactText"
                (keydown.enter)="addKbFact()"
                placeholder="Fait durable à retenir..." />
              <button type="button" class="pill-btn ok" (click)="addKbFact()">+</button>
            </div>
            <div *ngFor="let f of coach.userKb().facts" class="kb-row">
              <span><strong>[{{ f.category }}]</strong> {{ f.content }}</span>
              <button type="button" class="pill-btn" (click)="coach.deleteKbFact(f.id)">✕</button>
            </div>
          </div>

          <div class="panel-card">
            <strong>⚙️ Nœuds IA & Audio (PC2-Nitro / Fallback)</strong>
            <div class="input-row">
              <input class="txt-input" [(ngModel)]="coachEndpointDraft" placeholder="Ollama /api/chat URL" />
              <input class="txt-input" style="max-width:190px;" [(ngModel)]="coachModelDraft" placeholder="lfm3-omni:latest" />
            </div>
            <div class="input-row">
              <input class="txt-input" [(ngModel)]="sttEndpointDraft" placeholder="STT /v1/audio/transcriptions URL" />
              <input class="txt-input" [(ngModel)]="ttsEndpointDraft" placeholder="TTS /v1/audio/speech URL" />
            </div>
            <div class="pill-row" style="justify-content:space-between;">
              <label style="font-size:12px; display:flex; align-items:center; gap:6px;">
                <input type="checkbox" [ngModel]="voice.config().autoSpeakReplies" (ngModelChange)="voice.updateConfig({ autoSpeakReplies: $event })" />
                🔊 Réponse vocale auto (TTS)
              </label>
              <button type="button" class="pill-btn active" (click)="saveEndpoints()">Enregistrer</button>
            </div>
          </div>
        </ng-container>
      </div>
    </div>
  `
})
export class CoachRoadAssistantComponent implements OnInit {
  @Input() dark = true;

  store = inject(TaskstickStoreService);
  voice = inject(VoiceDiarizationService);
  coach = inject(PersonalCoachService);

  streams = BUSINESS_STREAMS;
  mode: 'road' | 'diarize' | 'coach' = 'road';
  readonly queueIndex = signal<number>(0);

  readonly allOpenActionable = computed<ADHDPostItNote[]>(() => {
    const roots = this.store.keystoneEntryPoints();
    return roots.length > 0
      ? roots
      : this.store.notes().filter(n => this.store.isNoteOpen(n) && !this.store.isThemaNote(n));
  });

  readonly drivingQueue = computed<ADHDPostItNote[]>(() => {
    const stream = this.coach.activeDrivingStream();
    const list = this.allOpenActionable();
    if (stream === 'all') return list;
    return list.filter(n => {
      const sid = n.businessStream || this.store.streamUnifier.categorizeStream(n.title, n.content, n.tags).id;
      return sid === stream;
    });
  });

  readonly safeQueueIdx = computed<number>(() => {
    const len = this.drivingQueue().length;
    if (len === 0) return 0;
    return ((this.queueIndex() % len) + len) % len;
  });

  readonly currentDrivingTask = computed<ADHDPostItNote | null>(() => {
    const q = this.drivingQueue();
    return q.length > 0 ? q[this.safeQueueIdx()] : null;
  });

  quickCommand = '';
  manualTurnText = '';
  chatDraft = '';
  exportProfile: 'human_handover' | 'ai_agent' = 'human_handover';
  consolidatedMarkdown = '';
  consolidationNotice = '';

  newFactCategory: KbFact['category'] = 'home';
  newFactText = '';

  coachEndpointDraft = '';
  coachModelDraft = '';
  sttEndpointDraft = '';
  ttsEndpointDraft = '';

  ngOnInit() {
    this.coachEndpointDraft = this.coach.config().endpoint;
    this.coachModelDraft = this.coach.config().model;
    this.sttEndpointDraft = this.voice.config().sttEndpoint;
    this.ttsEndpointDraft = this.voice.config().ttsEndpoint;
  }

  async switchDrivingBoard(boardId: string) {
    await this.store.switchDate(boardId);
    this.queueIndex.set(0);
  }

  async unifyBoardsHandsFree() {
    await this.coach.sendMessage('Unifie mes tableaux', MASTER_BOARD_ID);
    this.queueIndex.set(0);
  }

  selectDrivingStream(streamId: BusinessStreamId | 'all') {
    this.coach.activeDrivingStream.set(streamId);
    this.queueIndex.set(0);
  }

  countForStream(streamId: BusinessStreamId): number {
    return this.allOpenActionable().filter(n => {
      const sid = n.businessStream || this.store.streamUnifier.categorizeStream(n.title, n.content, n.tags).id;
      return sid === streamId;
    }).length;
  }

  currentStreamLabel(): string {
    const task = this.currentDrivingTask();
    if (!task) return '⚡ FLUX CONDUITE';
    const meta = this.store.streamUnifier.getStreamMeta(
      task.businessStream || this.store.streamUnifier.categorizeStream(task.title, task.content, task.tags).id
    );
    return `${meta.icon} ${meta.label.toUpperCase()}`;
  }

  getLineageSummary(task: ADHDPostItNote): string {
    const parts: string[] = [];
    const evCount = task.evolutionLog?.length || 0;
    if (evCount > 1) {
      parts.push(`↻ Suivie sur ${evCount} dates (depuis ${task.firstSeenDate || task.evolutionLog![0].dateKey})`);
    } else if ((task.rolloverCount || 0) > 0) {
      parts.push(`↻ Reportée ${task.rolloverCount}×`);
    }
    const ancestors = this.store.getChainActionAncestors(task.id);
    if (ancestors.length > 0) {
      parts.push(`Suite de : ${ancestors[ancestors.length - 1].title}`);
    }
    const unlocked = this.store.transitiveUnlockMap().get(task.id) || 0;
    if (unlocked > 0) {
      parts.push(`Débloque ${unlocked} étape(s)`);
    }
    return parts.join(' · ');
  }

  stepQueue(delta: number) {
    const len = this.drivingQueue().length;
    if (len === 0) return;
    this.queueIndex.update(i => (i + delta + len) % len);
    const next = this.currentDrivingTask();
    if (next && this.voice.config().autoSpeakReplies) {
      const meta = this.store.streamUnifier.getStreamMeta(
        next.businessStream || this.store.streamUnifier.categorizeStream(next.title, next.content, next.tags).id
      );
      this.voice.speakMarkdown(`${meta.shortLabel} : ${next.title}`).catch(() => {});
    }
  }

  async readCurrentTaskAloud(task: ADHDPostItNote) {
    await this.coach.sendMessage('Brief priorités', this.store.selectedDateKey(), task);
  }

  async solveCurrentBlocker(task: ADHDPostItNote, spawnSubtask: boolean) {
    await this.coach.solveTaskIssue(task, spawnSubtask);
  }

  lastAssistantReply(): string {
    const list = this.coach.messages();
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].role === 'assistant') return list[i].content;
    }
    return '';
  }

  async toggleRoadVoice() {
    if (this.voice.isRecording()) {
      this.voice.stopSession();
    } else {
      await this.voice.startSession(async (seg) => {
        if (this.mode === 'road') {
          const lower = seg.transcript.trim().toLowerCase();
          if (/^(suivant|suivante|passe|skip|next)\b/.test(lower)) {
            this.stepQueue(1);
            return;
          }
          await this.coach.sendMessage(seg.transcript, this.store.selectedDateKey(), this.currentDrivingTask());
        }
      });
    }
  }

  async toggleDiarizeRecording() {
    if (this.voice.isRecording()) {
      this.voice.stopSession();
    } else {
      await this.voice.startSession();
    }
  }

  async completeTopTask(id: string) {
    await this.store.updateNote(id, { status: 'done_check', completedAt: Date.now() });
    const next = this.currentDrivingTask();
    const msg = next
      ? `Tâche validée ! Suivante : ${next.title}.`
      : 'Tâche validée ! Plus aucune action ouverte dans ce flux.';
    if (this.voice.config().autoSpeakReplies) {
      this.voice.speakMarkdown(msg).catch(() => {});
    }
  }

  async sendQuickRoadCommand() {
    if (!this.quickCommand.trim()) return;
    const text = this.quickCommand;
    this.quickCommand = '';
    await this.coach.sendMessage(text, this.store.selectedDateKey(), this.currentDrivingTask());
  }

  promptNewSpeaker() {
    if (typeof window === 'undefined') return;
    const label = window.prompt('Nom du locuteur :');
    if (label) this.voice.addSpeaker(label);
  }

  addManualTurn() {
    if (!this.manualTurnText.trim()) return;
    this.voice.commitManualTranscript(this.manualTurnText);
    this.manualTurnText = '';
  }

  async consolidateSession() {
    const segs = this.voice.segments();
    if (segs.length === 0) return;
    const res = await this.coach.consolidateAndApplyToBoard(
      segs,
      this.store.selectedDateKey(),
      this.exportProfile,
      `Notes Diarisées (${new Date().toISOString().slice(0, 10)})`
    );
    this.consolidatedMarkdown = res.session.consolidatedMarkdown || '';
    this.consolidationNotice = `✓ ${res.createdCount} Post-it classé(s) et relié(s) sur le tableau actif.`;
  }

  copyMarkdown() {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(this.consolidatedMarkdown).catch(() => {});
    }
  }

  downloadMarkdown() {
    const blob = new Blob([this.consolidatedMarkdown], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `taskstick-handoff-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async openCoachTab() {
    this.mode = 'coach';
    await this.coach.analyzeWorkspace();
  }

  async sendCoachChat() {
    if (!this.chatDraft.trim()) return;
    const text = this.chatDraft;
    this.chatDraft = '';
    await this.coach.sendMessage(text, this.store.selectedDateKey(), this.currentDrivingTask());
  }

  async createNoteFromOmission(title: string) {
    await this.store.addSmartTaskWithLineage({ title, boardKey: this.store.selectedDateKey() });
  }

  async addKbFact() {
    if (!this.newFactText.trim()) return;
    await this.coach.addKbFact(this.newFactCategory, this.newFactText, 'Coach Taskstick');
    this.newFactText = '';
  }

  exportKb() {
    const blob = new Blob([this.coach.exportUserKbJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'user_kb.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  importKb() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async (e: Event) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        await this.coach.importUserKbJson(await file.text());
      } catch { /* ignore invalid JSON */ }
    };
    input.click();
  }

  saveEndpoints() {
    this.coach.updateConfig({ endpoint: this.coachEndpointDraft, model: this.coachModelDraft });
    this.voice.updateConfig({ sttEndpoint: this.sttEndpointDraft, ttsEndpoint: this.ttsEndpointDraft });
  }
}
