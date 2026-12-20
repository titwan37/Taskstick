// src/app/services/stream-unifier.service.ts
import { Injectable, inject } from '@angular/core';
import {
  ADHDPostItNote,
  BusinessStreamId,
  BusinessStreamMeta,
  PostItColor,
  PostItEdge,
  PostItStatus,
  TaskEvolutionEntry,
  UnificationPreviewReport,
  WhiteboardZone
} from '../models/taskstick-graph.model';
import { BoardSimilarityService } from './board-similarity.service';
import { StorageMigrationAdapter } from './storage-migration.adapter';

export const BUSINESS_STREAMS: BusinessStreamMeta[] = [
  {
    id: 'legal_admin',
    label: 'Admin & Juridique',
    shortLabel: 'Admin',
    icon: '⚖️',
    color: 'yellow',
    hex: '#f59e0b'
  },
  {
    id: 'career_jobs',
    label: 'Carrière & Jobs',
    shortLabel: 'Jobs',
    icon: '💼',
    color: 'orange',
    hex: '#ff7700'
  },
  {
    id: 'tech_projects',
    label: 'Tech & Projets',
    shortLabel: 'Tech',
    icon: '💻',
    color: 'blue',
    hex: '#38bdf8'
  },
  {
    id: 'home_maintenance',
    label: 'Maison & Réparations',
    shortLabel: 'Maison',
    icon: '🏠',
    color: 'pink',
    hex: '#ec4899'
  },
  {
    id: 'road_errands',
    label: 'Route & Déplacements',
    shortLabel: 'Route',
    icon: '🚗',
    color: 'green',
    hex: '#10b981'
  },
  {
    id: 'inbox_general',
    label: 'Général & Idées',
    shortLabel: 'Général',
    icon: '📥',
    color: 'purple',
    hex: '#a855f7'
  }
];

const STREAM_KEYWORDS: Record<Exclude<BusinessStreamId, 'inbox_general'>, string[]> = {
  legal_admin: [
    'avocat', 'betreibungsamt', 'auszug', 'strassenverkehrsamt', 'strassenverkehrsam',
    'unia', 'artzkasse', 'aerztekasse', 'arztekasse', 'zav', 'groth', 'lettre', 'courrier',
    'recommande', 'impot', 'impots', 'steuer', 'facture', 'assurance', 'krankenkasse',
    'tribunal', 'gericht', 'contrat', 'dossier', 'consultation', 'freeconsultation',
    'juridique', 'admin', 'banque', 'amende', 'police', 'notaire', 'bail', 'loyer', 'attestation'
  ],
  career_jobs: [
    'job', 'jobs', 'portefolio', 'portfolio', 'cv', 'resume', 'linkedin', 'aristo',
    'recruteur', 'entretien', 'interview', 'candidature', 'offre', 'mission', 'client',
    'freelance', 'salaire', 'feedback', 'carriere', 'networking', 'bilan'
  ],
  tech_projects: [
    'archivist', 'brickforge', 'codbot', 'taskstick', 'reposcroller', 'sumi', 'publisher',
    'code', 'coder', 'api', 'bug', 'fix', 'deploy', 'build', 'refactor', 'test', 'git',
    'github', 'frontend', 'backend', 'ollama', 'ai', 'agent', 'app', 'feature', 'script', 'server'
  ],
  home_maintenance: [
    'reparer', 'karscher', 'karcher', 'scooter', 'nettoyer', 'sol', 'dame', 'vendredi',
    'menage', 'maison', 'famille', 'garage', 'jardin', 'plombier', 'electricite', 'ampoule',
    'acheter', 'courses', 'lait', 'pain', 'cuisine', 'linge', 'poubelle', 'bricolage', 'meuble'
  ],
  road_errands: [
    'route', 'trajet', 'voiture', 'auto', 'moto', 'essence', 'parking', 'passer',
    'deposer', 'recuperer', 'chercher', 'livraison', 'poste', 'colis', 'rdv', 'zurich',
    'affoltern', 'gare', 'train', 'aeroport', 'appeler', 'telephoner'
  ]
};

export interface StreamIssueSolution {
  stream: BusinessStreamMeta;
  diagnosis: string;
  steps: string[];
  nextMicroAction: string;
  spokenScript: string;
}

@Injectable({ providedIn: 'root' })
export class StreamUnifierService {
  private similarity = inject(BoardSimilarityService);
  private migration = inject(StorageMigrationAdapter);

  getStreams(): BusinessStreamMeta[] {
    return BUSINESS_STREAMS;
  }

  getStreamMeta(id?: BusinessStreamId): BusinessStreamMeta {
    return BUSINESS_STREAMS.find(s => s.id === id) || BUSINESS_STREAMS[BUSINESS_STREAMS.length - 1];
  }

  /**
   * Classifies any task into its primary Daily Business Stream using accent-folded keyword & tag scoring.
   */
  categorizeStream(title: string, content = '', tags: string[] = []): BusinessStreamMeta {
    // Check explicit stream tag first
    for (const rawTag of tags) {
      const cleanTag = rawTag.replace(/^#/, '').toLowerCase();
      if (cleanTag.startsWith('stream-')) {
        const id = cleanTag.replace('stream-', '') as BusinessStreamId;
        const explicit = BUSINESS_STREAMS.find(s => s.id === id);
        if (explicit) return explicit;
      }
      if (cleanTag === 'maison' || cleanTag === 'home') return this.getStreamMeta('home_maintenance');
      if (cleanTag === 'admin' || cleanTag === 'legal') return this.getStreamMeta('legal_admin');
      if (cleanTag === 'jobs' || cleanTag === 'work') return this.getStreamMeta('career_jobs');
      if (cleanTag === 'tech' || cleanTag === 'dev') return this.getStreamMeta('tech_projects');
      if (cleanTag === 'route' || cleanTag === 'road') return this.getStreamMeta('road_errands');
    }

    const haystack = this.similarity.normalizeText(`${title} ${content} ${tags.join(' ')}`);
    const words = haystack.split(' ').filter(Boolean);

    let bestId: BusinessStreamId = 'inbox_general';
    let bestScore = 0;

    for (const [streamId, kwList] of Object.entries(STREAM_KEYWORDS) as Array<[Exclude<BusinessStreamId, 'inbox_general'>, string[]]>) {
      let score = 0;
      for (const kw of kwList) {
        if (words.includes(kw)) {
          score += 2;
        } else if (kw.length >= 4 && haystack.includes(kw)) {
          score += 1.2;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestId = streamId;
      }
    }

    return this.getStreamMeta(bestId);
  }

  /**
   * Sanitizes a raw or legacy Post-it note:
   * - Removes stacked prefixes like "task: (yellow) ", "[ ] (pink) ", trailing "sous-tâche thème"
   * - Preserves true status (completed status always wins over a stale '[ ]' prefix in title!)
   * - Assigns BusinessStreamId and harmonizes tags.
   */
  sanitizeLegacyNote(note: ADHDPostItNote): ADHDPostItNote {
    const alreadyDone = note.status === 'done_check' || note.status === 'done_cross';
    const extracted = this.migration.extractStructuredTokens(note.title, note.color, note.status);

    const resolvedStatus: PostItStatus = alreadyDone ? note.status : extracted.status;
    const mergedTags = Array.from(
      new Set([
        ...(note.tags || []).map(t => t.replace(/^#/, '').trim().toLowerCase()).filter(Boolean),
        ...extracted.tags
      ])
    );

    // Ensure a subtask is not simultaneously tagged 'thème'
    if (mergedTags.includes('sous-tâche')) {
      const idx = mergedTags.indexOf('thème');
      if (idx >= 0) mergedTags.splice(idx, 1);
    }

    const stream = this.categorizeStream(extracted.cleanTitle, note.content || '', mergedTags);
    const streamTag = `stream-${stream.id}`;
    const withoutOldStreamTags = mergedTags.filter(t => !t.startsWith('stream-'));
    withoutOldStreamTags.push(streamTag);

    const resolvedNature = note.nature || extracted.nature || 'action';
    const dateFromZone = note.zoneId && /^\d{8}$/.test(note.zoneId) ? note.zoneId : undefined;

    return {
      ...note,
      title: extracted.cleanTitle,
      color: extracted.color || note.color || stream.color,
      status: resolvedStatus,
      nature: resolvedNature,
      tags: withoutOldStreamTags,
      businessStream: stream.id,
      firstSeenDate: note.firstSeenDate || dateFromZone,
      lastTouchedDate: note.lastTouchedDate || dateFromZone,
      completedAt: (resolvedStatus === 'done_check' || resolvedStatus === 'done_cross')
        ? (note.completedAt || note.updatedAt || Date.now())
        : undefined
    };
  }

  private isCompletedStatus(status: PostItStatus): boolean {
    return status === 'done_check' || status === 'done_cross';
  }

  /**
   * Chronologically replays all historical daily & persistent boards into a single consistent
   * Living Master Graph ('board-master'), deduplicating tasks, tracking status evolution,
   * wiring logical lineage/filiation edges, and creating clean stream WhiteboardZones.
   */
  buildUnifiedMasterGraph(
    allNotes: ADHDPostItNote[],
    allEdges: PostItEdge[]
  ): {
    preview: UnificationPreviewReport;
    masterNotes: ADHDPostItNote[];
    masterEdges: PostItEdge[];
    masterZones: WhiteboardZone[];
  } {
    // Sort source boards chronologically: YYYYMMDD oldest -> newest, then persistent boards, then board-master
    const boardBuckets = new Map<string, ADHDPostItNote[]>();
    for (const n of allNotes) {
      const bKey = n.zoneId || 'unknown';
      if (!boardBuckets.has(bKey)) boardBuckets.set(bKey, []);
      boardBuckets.get(bKey)!.push(n);
    }

    const orderedBoardKeys = Array.from(boardBuckets.keys()).sort((a, b) => {
      const aIsDate = /^\d{8}$/.test(a);
      const bIsDate = /^\d{8}$/.test(b);
      if (aIsDate && bIsDate) return a.localeCompare(b);
      if (aIsDate && !bIsDate) return -1;
      if (!aIsDate && bIsDate) return 1;
      if (a === 'board-master') return -1;
      if (b === 'board-master') return 1;
      return a.localeCompare(b);
    });

    const canonicalNotes: ADHDPostItNote[] = [];
    const oldIdToCanonicalId = new Map<string, string>();
    let duplicatesMerged = 0;
    const now = Date.now();

    for (const boardKey of orderedBoardKeys) {
      const rawList = boardBuckets.get(boardKey) || [];
      const effectiveDate = /^\d{8}$/.test(boardKey)
        ? boardKey
        : new Date().toISOString().slice(0, 10).replace(/-/g, '');

      for (const rawNote of rawList) {
        const clean = this.sanitizeLegacyNote(rawNote);
        const stepDate = clean.lastTouchedDate || effectiveDate;

        // Find matching canonical note
        let matchedIdx = -1;
        let bestScore = 0;
        for (let i = 0; i < canonicalNotes.length; i++) {
          const existing = canonicalNotes[i];
          if (existing.id === clean.id) {
            matchedIdx = i;
            bestScore = 1;
            break;
          }
          const sim = this.similarity.computeNoteSimilarity(existing, clean);
          if (sim.score >= 0.72 && sim.score > bestScore) {
            bestScore = sim.score;
            matchedIdx = i;
          }
        }

        if (matchedIdx >= 0) {
          duplicatesMerged++;
          const target = canonicalNotes[matchedIdx];
          oldIdToCanonicalId.set(rawNote.id, target.id);

          const mergePatch = this.similarity.mergeSimilarPair(target, clean);

          // Monotonic completion: once marked done on any date, stay done!
          let finalStatus: PostItStatus = target.status;
          let completedAt = target.completedAt;
          if (this.isCompletedStatus(target.status)) {
            finalStatus = target.status === 'done_check' || clean.status === 'done_check' ? 'done_check' : 'done_cross';
            completedAt = completedAt || clean.completedAt || now;
          } else if (this.isCompletedStatus(clean.status)) {
            finalStatus = clean.status;
            completedAt = clean.completedAt || now;
          } else if (clean.status === 'in_progress' || target.status === 'in_progress') {
            finalStatus = 'in_progress';
          }

          const prevLog: TaskEvolutionEntry[] = [...(target.evolutionLog || [])];
          if (!prevLog.some(e => e.dateKey === stepDate && e.status === clean.status)) {
            prevLog.push({ dateKey: stepDate, title: clean.title, status: clean.status });
          }

          const firstSeen = [target.firstSeenDate, clean.firstSeenDate, stepDate]
            .filter((d): d is string => !!d)
            .sort()[0];
          const lastTouched = [target.lastTouchedDate, clean.lastTouchedDate, stepDate]
            .filter((d): d is string => !!d)
            .sort()
            .pop();

          // Prefer cleaner/longer descriptive title if one was truncated, and re-evaluate stream
          const bestTitle = clean.title.length >= target.title.length ? clean.title : target.title;
          const unifiedTags = Array.from(new Set([...(mergePatch.tags || []), ...clean.tags]));
          const stream = this.categorizeStream(bestTitle, mergePatch.content || '', unifiedTags);

          canonicalNotes[matchedIdx] = {
            ...target,
            ...mergePatch,
            title: bestTitle,
            status: finalStatus,
            completedAt,
            businessStream: stream.id,
            color: target.businessStream === 'inbox_general' ? stream.color : target.color,
            tags: Array.from(new Set([...unifiedTags.filter(t => !t.startsWith('stream-')), `stream-${stream.id}`])),
            firstSeenDate: firstSeen,
            lastTouchedDate: lastTouched,
            evolutionLog: prevLog,
            zoneId: 'board-master',
            updatedAt: Math.max(target.updatedAt || 0, clean.updatedAt || 0, now)
          };
        } else {
          const canonicalId = rawNote.zoneId === 'board-master'
            ? rawNote.id
            : `master-${now}-${canonicalNotes.length + 1}-${Math.random().toString(36).slice(2, 6)}`;
          oldIdToCanonicalId.set(rawNote.id, canonicalId);

          const initialLog: TaskEvolutionEntry[] = clean.evolutionLog?.length
            ? [...clean.evolutionLog]
            : [{ dateKey: stepDate, title: clean.title, status: clean.status }];

          canonicalNotes.push({
            ...clean,
            id: canonicalId,
            zoneId: 'board-master',
            clusterId: undefined,
            lineageOriginId: clean.lineageOriginId || rawNote.id,
            firstSeenDate: clean.firstSeenDate || stepDate,
            lastTouchedDate: clean.lastTouchedDate || stepDate,
            evolutionLog: initialLog,
            updatedAt: now
          });
        }
      }
    }

    // Remap existing edges onto canonical IDs without self-loops or duplicates
    const masterEdges: PostItEdge[] = [];
    const edgeKeySet = new Set<string>();
    const adj = new Map<string, Set<string>>();

    const createsCycle = (src: string, tgt: string): boolean => {
      if (src === tgt) return true;
      const stack = [tgt];
      const visited = new Set<string>();
      while (stack.length > 0) {
        const curr = stack.pop()!;
        if (curr === src) return true;
        if (!visited.has(curr)) {
          visited.add(curr);
          for (const next of adj.get(curr) || []) stack.push(next);
        }
      }
      return false;
    };

    const tryAddEdge = (srcId: string, tgtId: string, type: PostItEdge['type']): boolean => {
      if (!srcId || !tgtId || srcId === tgtId) return false;
      const key = `${srcId}->${tgtId}`;
      if (edgeKeySet.has(key) || createsCycle(srcId, tgtId)) return false;
      edgeKeySet.add(key);
      if (!adj.has(srcId)) adj.set(srcId, new Set());
      adj.get(srcId)!.add(tgtId);
      masterEdges.push({
        id: `medge-${srcId}-${tgtId}-${masterEdges.length + 1}`,
        sourceId: srcId,
        targetId: tgtId,
        type
      });
      return true;
    };

    for (const e of allEdges) {
      const cSrc = oldIdToCanonicalId.get(e.sourceId);
      const cTgt = oldIdToCanonicalId.get(e.targetId);
      if (cSrc && cTgt) {
        tryAddEdge(cSrc, cTgt, e.type);
      }
    }

    // Infer logical continuity & filiation edges inside each Business Stream
    let inferredFiliations = 0;
    const byStreamNotes = new Map<BusinessStreamId, ADHDPostItNote[]>();
    for (const s of BUSINESS_STREAMS) byStreamNotes.set(s.id, []);
    for (const n of canonicalNotes) {
      const sid = n.businessStream || 'inbox_general';
      byStreamNotes.get(sid)!.push(n);
    }

    for (const [, group] of byStreamNotes.entries()) {
      if (group.length < 2) continue;
      // Sort chronologically by firstSeenDate so earlier initiatives become upstream parents
      const chronological = [...group].sort((a, b) =>
        (a.firstSeenDate || '').localeCompare(b.firstSeenDate || '') || a.createdAt - b.createdAt
      );
      const themes = chronological.filter(n => n.nature === 'theme');

      for (let i = 0; i < chronological.length; i++) {
        const curr = chronological[i];
        const hasIncoming = masterEdges.some(e => e.targetId === curr.id);
        if (hasIncoming || curr.nature === 'theme') continue;

        // 1. Look for a moderately similar earlier note in the same stream (0.34 <= sim < 0.72)
        let bestParent: ADHDPostItNote | null = null;
        let bestSim = 0;
        for (let j = 0; j < i; j++) {
          const candidate = chronological[j];
          const sim = this.similarity.computeNoteSimilarity(candidate, curr);
          if (sim.score >= 0.34 && sim.score > bestSim) {
            bestSim = sim.score;
            bestParent = candidate;
          }
        }

        if (bestParent) {
          const relType = bestParent.nature === 'theme' ? 'parent_of' : 'depends_on';
          if (tryAddEdge(bestParent.id, curr.id, relType)) {
            inferredFiliations++;
          }
        } else if (themes.length > 0) {
          // Attach under the closest theme in the same stream
          if (tryAddEdge(themes[0].id, curr.id, 'parent_of')) {
            inferredFiliations++;
          }
        }
      }
    }

    // Build clean, non-overlapping Stream Regions (WhiteboardZones) wrapping each stream's cards
    const masterZones: WhiteboardZone[] = [];
    const cardW = 220;
    const cardH = 175;
    const gapX = 40;
    const gapY = 36;
    const padX = 44;
    const padTop = 58;
    const padBottom = 40;
    const colsPerZone = 3;

    let zoneCursorX = 60;
    let zoneCursorY = 70;
    let rowMaxH = 0;
    let zoneColIdx = 0;

    for (const streamMeta of BUSINESS_STREAMS) {
      const group = byStreamNotes.get(streamMeta.id) || [];
      if (group.length === 0) continue;

      // Sort open tasks first, completed tasks after inside each stream zone
      group.sort((a, b) => {
        const aDone = this.isCompletedStatus(a.status) ? 1 : 0;
        const bDone = this.isCompletedStatus(b.status) ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        return (b.rolloverCount || 0) - (a.rolloverCount || 0);
      });

      const usedCols = Math.min(colsPerZone, group.length);
      const usedRows = Math.ceil(group.length / colsPerZone);
      const zoneW = padX * 2 + usedCols * cardW + Math.max(0, usedCols - 1) * gapX;
      const zoneH = padTop + padBottom + usedRows * cardH + Math.max(0, usedRows - 1) * gapY;

      group.forEach((note, idx) => {
        const c = idx % colsPerZone;
        const r = Math.floor(idx / colsPerZone);
        note.position = {
          x: zoneCursorX + padX + c * (cardW + gapX),
          y: zoneCursorY + padTop + r * (cardH + gapY)
        };
        note.color = note.color || streamMeta.color;
      });

      masterZones.push({
        id: `zone-master-${streamMeta.id}`,
        label: `${streamMeta.icon} ${streamMeta.label} (${group.length})`,
        colorCode: streamMeta.hex,
        boardId: 'board-master',
        bounds: {
          x: zoneCursorX,
          y: zoneCursorY,
          width: zoneW,
          height: zoneH
        }
      });

      rowMaxH = Math.max(rowMaxH, zoneH);
      zoneColIdx++;
      if (zoneColIdx >= 2) {
        zoneColIdx = 0;
        zoneCursorX = 60;
        zoneCursorY += rowMaxH + 80;
        rowMaxH = 0;
      } else {
        zoneCursorX += zoneW + 90;
      }
    }

    // Build dry-run / summary report
    const byStreamCounts: Record<BusinessStreamId, number> = {
      legal_admin: 0,
      career_jobs: 0,
      tech_projects: 0,
      home_maintenance: 0,
      road_errands: 0,
      inbox_general: 0
    };
    let openCount = 0;
    let completedCount = 0;
    for (const n of canonicalNotes) {
      const sid = n.businessStream || 'inbox_general';
      byStreamCounts[sid] = (byStreamCounts[sid] || 0) + 1;
      if (this.isCompletedStatus(n.status)) completedCount++;
      else openCount++;
    }

    const sampleEvolutions = [...canonicalNotes]
      .filter(n => (n.evolutionLog?.length || 0) >= 2 || (n.rolloverCount || 0) >= 1)
      .sort((a, b) => (b.evolutionLog?.length || 0) - (a.evolutionLog?.length || 0))
      .slice(0, 6)
      .map(n => ({
        title: n.title,
        dates: Array.from(new Set((n.evolutionLog || []).map(e => e.dateKey))),
        finalStatus: n.status,
        stream: n.businessStream || 'inbox_general'
      }));

    const nonMasterBoardsCount = orderedBoardKeys.filter(k => k !== 'board-master').length;

    return {
      preview: {
        sourceBoardCount: nonMasterBoardsCount,
        rawNoteCount: allNotes.length,
        canonicalNoteCount: canonicalNotes.length,
        duplicatesMerged,
        openCount,
        completedCount,
        inferredFiliations,
        byStream: byStreamCounts,
        sampleEvolutions
      },
      masterNotes: canonicalNotes,
      masterEdges,
      masterZones
    };
  }

  /**
   * Finds the best existing task on a board to either merge into (duplicate >= 0.85)
   * or link after as a logical continuation (0.34 <= score < 0.85 in same business stream).
   */
  findBestLineageParent(
    candidate: { title: string; content?: string; tags?: string[]; businessStream?: BusinessStreamId },
    existingNotes: ADHDPostItNote[]
  ): { match: ADHDPostItNote; score: number; relation: 'duplicate' | 'continuation' } | null {
    const stream = candidate.businessStream
      ? this.getStreamMeta(candidate.businessStream)
      : this.categorizeStream(candidate.title, candidate.content || '', candidate.tags || []);

    const probe: ADHDPostItNote = {
      id: '__probe__',
      title: candidate.title,
      content: candidate.content || '',
      tags: candidate.tags || [],
      businessStream: stream.id,
      color: stream.color,
      status: 'open',
      position: { x: 0, y: 0 },
      zIndex: 1,
      cognitiveLoad: 'low',
      estimatedMinutes: 15,
      isBlocked: false,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    let bestMatch: ADHDPostItNote | null = null;
    let bestScore = 0;

    for (const existing of existingNotes) {
      const sim = this.similarity.computeNoteSimilarity(existing, probe);
      const sameStream = (existing.businessStream || this.categorizeStream(existing.title, existing.content, existing.tags).id) === stream.id;
      const adjusted = sameStream ? Math.min(1, sim.score + 0.08) : sim.score;
      if (adjusted > bestScore) {
        bestScore = adjusted;
        bestMatch = existing;
      }
    }

    if (!bestMatch || bestScore < 0.36) return null;
    return {
      match: bestMatch,
      score: Math.round(bestScore * 100) / 100,
      relation: bestScore >= 0.85 ? 'duplicate' : 'continuation'
    };
  }

  /**
   * Generates a crisp, driving-friendly 3-step business-stream resolution plan
   * when the user is stuck or asks how to solve a task while on the road.
   */
  generateStreamIssueResolution(
    note: ADHDPostItNote,
    upstream: ADHDPostItNote[] = [],
    downstream: ADHDPostItNote[] = []
  ): StreamIssueSolution {
    const stream = this.getStreamMeta(
      note.businessStream || this.categorizeStream(note.title, note.content, note.tags).id
    );
    const rollovers = note.rolloverCount || Math.max(0, (note.evolutionLog?.length || 1) - 1);
    const prereqHint = upstream.length > 0 ? `Prérequis lié : ${upstream[0].title}. ` : '';
    const unlockHint = downstream.length > 0 ? `Débloque ${downstream.length} suite(s).` : '';

    let diagnosis = '';
    let steps: string[] = [];
    let nextMicroAction = '';

    switch (stream.id) {
      case 'legal_admin':
        diagnosis = `${prereqHint}Dossier administratif/juridique${rollovers >= 2 ? ` reporté ${rollovers} fois (friction documentaire ou attente guichet)` : ''}. ${unlockHint}`.trim();
        steps = [
          `Isoler le numéro de référence / dossier pour « ${note.title} »`,
          `Appeler directement le service ou dicter un email/courrier court de 4 lignes`,
          `Noter le nom de l'interlocuteur + date butoir de relance dans le Checkpoint`
        ];
        nextMicroAction = `Appeler / préparer la référence pour ${note.title} (10m)`;
        break;

      case 'career_jobs':
        diagnosis = `${prereqHint}Flux Carrière/Jobs${rollovers >= 2 ? ` en attente depuis ${rollovers} reports (perfectionnisme ou cadrage)` : ''}. ${unlockHint}`.trim();
        steps = [
          `Fixer un livrable "version 80% suffisante" en 15 minutes pour « ${note.title} »`,
          `Envoyer le message / lien / feedback au contact cible aujourd'hui`,
          `Planifier une relance courte à J+4`
        ];
        nextMicroAction = `Envoyer un point rapide ou brouillon v1 pour ${note.title} (15m)`;
        break;

      case 'tech_projects':
        diagnosis = `${prereqHint}Flux Tech/Projet${rollovers >= 2 ? ` reporté ${rollovers} fois (scope trop large)` : ''}. ${unlockHint}`.trim();
        steps = [
          `Isoler le plus petit cas reproductible ou fichier unique de « ${note.title} »`,
          `Coder/tester la tranche minimale sans refactoring annexe (15 min)`,
          `Committer et noter la suite exacte dans le Checkpoint RAM`
        ];
        nextMicroAction = `Ouvrir le fichier cible et valider le cas minimal de ${note.title} (15m)`;
        break;

      case 'home_maintenance':
        diagnosis = `${prereqHint}Flux Maison/Réparation${rollovers >= 2 ? ` en suspens (${rollovers} reports — pièce ou créneau manquant)` : ''}. ${unlockHint}`.trim();
        steps = [
          `Vérifier en 2 min s'il manque une pièce, un produit ou un rendez-vous pour « ${note.title} »`,
          `Si achat/appel requis : l'ajouter au flux Route ; sinon bloquer un créneau de 15 min ce soir`,
          `Tester et clôturer immédiatement`
        ];
        nextMicroAction = `Vérifier pièce/outil requis pour ${note.title} (5m)`;
        break;

      case 'road_errands':
        diagnosis = `${prereqHint}Action mobile / déplacement faisable en profitant du trajet. ${unlockHint}`.trim();
        steps = [
          `Vérifier horaires / adresse ou passer l'appel mains-libres maintenant pour « ${note.title} »`,
          `Regrouper avec le prochain arrêt sur votre itinéraire`,
          `Valider vocalement dès l'étape effectuée`
        ];
        nextMicroAction = `Passer l'appel ou caler l'arrêt GPS pour ${note.title} (5m)`;
        break;

      default:
        diagnosis = `${prereqHint}Tâche générale${rollovers >= 2 ? ` reportée ${rollovers} fois` : ''}. ${unlockHint}`.trim();
        steps = [
          `Clarifier le résultat concret attendu en 1 phrase pour « ${note.title} »`,
          `Exécuter la première micro-action de moins de 10 minutes`,
          `Valider ou déléguer la suite`
        ];
        nextMicroAction = `Définir et lancer le 1er pas de 10m pour ${note.title}`;
        break;
    }

    const spokenScript = `${stream.label}. ${diagnosis} Plan en 3 points : Un, ${steps[0]}. Deux, ${steps[1]}. Trois, ${steps[2]}.`;

    return {
      stream,
      diagnosis,
      steps,
      nextMicroAction,
      spokenScript
    };
  }
}
