// src/app/services/lineage-kg-builder.service.ts
import { Injectable, inject } from '@angular/core';
import {
  ADHDPostItNote,
  BoardMeta,
  PostItColor,
  PostItEdge,
  WhiteboardZone
} from '../models/taskstick-graph.model';
import { BoardSimilarityService } from './board-similarity.service';

export interface LineageEra {
  id: string;
  label: string;
  sub: string;
  year: number;
  count: number;
  tint: string;
  top: number;
  h: number;
}

export interface LineageSchool {
  id: string;
  name: string;
  subtitle: string;
  color: string;
  glow: string;
}

export interface LineageLinkType {
  label: string;
  dash: string;
  w: number;
  color: string;
  priority: number;
}

export interface LineageCard {
  id: string;
  kind: 'person' | 'entity';
  name: string;
  era: string;
  school: string;
  date: string;
  boardKey: string;
  status: ADHDPostItNote['status'];
  rolloverCount: number;
  roles: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  noteRef: ADHDPostItNote;
}

export interface LineageEdge {
  id: string;
  from: string;
  to: string;
  type: 'deshi' | 'certification' | 'fulfills' | 'influence' | 'dojo' | 'collab';
  direction: 'forward' | 'both';
  note: string;
}

export interface LineageGraphPayload {
  meta: { nodeCount: number; edgeCount: number; eraCount: number; topicCount: number };
  eras: LineageEra[];
  schools: Record<string, LineageSchool>;
  linkTypes: Record<string, LineageLinkType>;
  people: LineageCard[];
  entities: LineageCard[];
  edges: LineageEdge[];
  canvasW: number;
  canvasH: number;
}

export interface LineageAdjacency {
  byFrom: Map<string, LineageEdge[]>;
  byTo: Map<string, LineageEdge[]>;
  neighbors: Map<string, Set<string>>;
  byFromPrimary: Map<string, LineageEdge[]>;
  byToPrimary: Map<string, LineageEdge[]>;
}

const COLOR_HEX: Record<PostItColor, string> = {
  yellow: '#f59e0b',
  pink: '#ec4899',
  blue: '#38bdf8',
  green: '#34d399',
  purple: '#a78bfa',
  orange: '#ff7700'
};

export const LINEAGE_LINK_TYPES: Record<string, LineageLinkType> = {
  deshi: { label: 'Lignée / Report', dash: '', w: 2.0, color: '#d4a017', priority: 6 },
  certification: { label: 'Jalon / Pivot', dash: '', w: 2.2, color: '#38bdf8', priority: 7 },
  fulfills: { label: 'Dépendance (DAG)', dash: '', w: 2.1, color: '#34d399', priority: 7 },
  influence: { label: 'Proximité Sémantique', dash: '5 4', w: 1.45, color: '#a78bfa', priority: 4 },
  dojo: { label: 'Thème → Étape', dash: '3 3', w: 1.4, color: '#fb7185', priority: 3 },
  collab: { label: 'Tag Partagé / Synergie', dash: '2 4', w: 1.2, color: '#94a3b8', priority: 2 }
};

const GENERIC_TAGS = new Set([
  'thème', 'theme', 'sous-tâche', 'subtask', 'pivot', 'milestone', 'jalon', 'vocal', 'action'
]);

const ERA_TINTS = ['#cb764e', '#3b82f6', '#10b981', '#a855f7', '#ec4899', '#f59e0b'];

@Injectable({ providedIn: 'root' })
export class LineageKgBuilderService {
  private similarity = inject(BoardSimilarityService);

  buildGraph(
    notes: ADHDPostItNote[],
    edges: PostItEdge[],
    boards: BoardMeta[],
    zones: WhiteboardZone[] = []
  ): LineageGraphPayload {
    const schools: Record<string, LineageSchool> = {};
    const zoneLabelByBoard = new Map<string, string>();
    for (const z of zones) {
      if (z.boardId && !zoneLabelByBoard.has(z.boardId)) {
        zoneLabelByBoard.set(z.boardId, z.label);
      }
    }

    const ensureSchool = (id: string, name: string, subtitle: string, color: string) => {
      if (!schools[id]) {
        schools[id] = { id, name, subtitle, color, glow: color };
      }
    };

    const boardMap = new Map(boards.map(b => [b.id, b]));
    const cards: LineageCard[] = [];

    for (const note of notes) {
      const boardKey = note.zoneId || 'unknown';
      const isPersistent = boardMap.has(boardKey) || boardKey.startsWith('board-');
      const eraId = isPersistent ? 'persistent' : (/^\d{8}$/.test(boardKey) ? boardKey : 'undated');

      // Determine topic/school from primary non-generic tag, board, or color
      const meaningfulTag = (note.tags || []).find(t => !GENERIC_TAGS.has(t.toLowerCase()));
      let schoolId = `color-${note.color}`;
      let schoolName = note.color.toUpperCase();
      let schoolSub = 'Catégorie couleur';
      let schoolColor = COLOR_HEX[note.color] || '#f59e0b';

      if (meaningfulTag) {
        schoolId = `tag-${meaningfulTag.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        schoolName = `#${meaningfulTag}`;
        schoolSub = 'Tag thématique';
      } else if (isPersistent) {
        const b = boardMap.get(boardKey);
        schoolId = `board-${boardKey}`;
        schoolName = b ? `${b.icon} ${b.title}` : boardKey;
        schoolSub = 'Tableau permanent';
        schoolColor = b?.colorCode || schoolColor;
      }

      ensureSchool(schoolId, schoolName, schoolSub, schoolColor);

      const isPivot = note.nature === 'pivot' || (note.tags || []).some(t => ['pivot', 'milestone', 'jalon'].includes(t));
      const isTheme = note.nature === 'theme' || note.isThema || (note.tags || []).some(t => ['thème', 'theme'].includes(t));
      const isEntity = isPivot || note.status === 'blocked' || note.isBlocked;

      const roles: string[] = [];
      if (isTheme) roles.push('THÈME');
      else if (isPivot) roles.push('PIVOT');
      else roles.push(note.status === 'done_check' || note.status === 'done_cross' ? 'DONE' : 'OPEN');

      if ((note.rolloverCount || 0) > 0) {
        roles.push(`↻${note.rolloverCount}`);
      }
      if (isPersistent) {
        const b = boardMap.get(boardKey);
        if (b) roles.push(b.icon);
      }

      const dateFormatted = /^\d{8}$/.test(boardKey)
        ? `${boardKey.slice(0, 4)}-${boardKey.slice(4, 6)}-${boardKey.slice(6)}`
        : (boardMap.get(boardKey)?.title || 'Permanent');

      cards.push({
        id: note.id,
        kind: isEntity ? 'entity' : 'person',
        name: note.title,
        era: eraId,
        school: schoolId,
        date: dateFormatted,
        boardKey,
        status: note.status,
        rolloverCount: note.rolloverCount || 0,
        roles,
        x: 160,
        y: 36,
        w: isEntity ? 162 : 176,
        h: isEntity ? 64 : 78,
        noteRef: note
      });
    }

    // Synthesize KG edges across all layers
    const cardMap = new Map(cards.map(c => [c.id, c]));
    const kgEdges: LineageEdge[] = [];
    const seenEdge = new Set<string>();

    const pushEdge = (e: LineageEdge) => {
      if (!cardMap.has(e.from) || !cardMap.has(e.to) || e.from === e.to) return;
      const key = `${e.from}->${e.to}:${e.type}`;
      if (seenEdge.has(key)) return;
      seenEdge.add(key);
      kgEdges.push(e);
    };

    // Layer 1: Explicit DAG & hierarchy edges
    for (const e of edges) {
      const src = cardMap.get(e.sourceId);
      const tgt = cardMap.get(e.targetId);
      if (!src || !tgt) continue;

      let type: LineageEdge['type'] = 'fulfills';
      let noteText = 'dépendance';
      if (e.type === 'parent_of') {
        type = 'dojo';
        noteText = 'contient';
      } else if (e.type === 'synergy') {
        type = 'collab';
        noteText = 'synergie';
      } else if (src.kind === 'entity' || tgt.kind === 'entity') {
        type = 'certification';
        noteText = 'jalon';
      }

      pushEdge({
        id: `kg-${e.id}`,
        from: e.sourceId,
        to: e.targetId,
        type,
        direction: 'forward',
        note: noteText
      });
    }

    // Layer 2: Chronological rollover backbone ('deshi') by lineageOriginId
    const byOrigin = new Map<string, LineageCard[]>();
    for (const c of cards) {
      const origin = c.noteRef.lineageOriginId || c.id;
      if (!byOrigin.has(origin)) byOrigin.set(origin, []);
      byOrigin.get(origin)!.push(c);
    }
    for (const [, group] of byOrigin.entries()) {
      if (group.length < 2) continue;
      group.sort((a, b) => a.era.localeCompare(b.era) || a.noteRef.createdAt - b.noteRef.createdAt);
      for (let i = 0; i < group.length - 1; i++) {
        pushEdge({
          id: `deshi-${group[i].id}-${group[i + 1].id}`,
          from: group[i].id,
          to: group[i + 1].id,
          type: 'deshi',
          direction: 'forward',
          note: `${group[i].date} → ${group[i + 1].date}`
        });
      }
    }

    // Layer 3: Cross-board semantic similarity ('influence') — capped per note for O(N) clarity
    if (cards.length <= 250) {
      for (let i = 0; i < cards.length; i++) {
        let addedForCard = 0;
        for (let j = i + 1; j < cards.length && addedForCard < 2; j++) {
          if (cards[i].boardKey === cards[j].boardKey) continue;
          const originA = cards[i].noteRef.lineageOriginId || cards[i].id;
          const originB = cards[j].noteRef.lineageOriginId || cards[j].id;
          if (originA === originB) continue;
          const sim = this.similarity.computeNoteSimilarity(cards[i].noteRef, cards[j].noteRef);
          if (sim.score >= 0.72) {
            const first = cards[i].era <= cards[j].era ? cards[i] : cards[j];
            const second = first === cards[i] ? cards[j] : cards[i];
            pushEdge({
              id: `inf-${first.id}-${second.id}`,
              from: first.id,
              to: second.id,
              type: 'influence',
              direction: 'forward',
              note: `${Math.round(sim.score * 100)}% proche`
            });
            addedForCard++;
          }
        }
      }
    }

    // Layer 4: Shared meaningful #tag bridges ('collab') — capped to 3 nearest per tag
    const byTag = new Map<string, LineageCard[]>();
    for (const c of cards) {
      for (const rawTag of c.noteRef.tags || []) {
        const t = rawTag.toLowerCase().trim();
        if (!t || GENERIC_TAGS.has(t)) continue;
        if (!byTag.has(t)) byTag.set(t, []);
        byTag.get(t)!.push(c);
      }
    }
    for (const [tag, group] of byTag.entries()) {
      if (group.length < 2) continue;
      for (let i = 0; i < Math.min(group.length - 1, 6); i++) {
        if (group[i].boardKey === group[i + 1].boardKey) continue;
        pushEdge({
          id: `tag-${tag}-${group[i].id}-${group[i + 1].id}`,
          from: group[i].id,
          to: group[i + 1].id,
          type: 'collab',
          direction: 'both',
          note: `#${tag}`
        });
      }
    }

    const people = cards.filter(c => c.kind === 'person');
    const entities = cards.filter(c => c.kind === 'entity');

    return this.layoutGraph({
      meta: {
        nodeCount: cards.length,
        edgeCount: kgEdges.length,
        eraCount: 0,
        topicCount: Object.keys(schools).length
      },
      eras: [],
      schools,
      linkTypes: LINEAGE_LINK_TYPES,
      people,
      entities,
      edges: kgEdges,
      canvasW: 1200,
      canvasH: 600
    });
  }

  /** Deterministic O(N) Era x Topic grid layout */
  layoutGraph(payload: LineageGraphPayload, maxCols = 6): LineageGraphPayload {
    const allCards = [...payload.people, ...payload.entities];
    const eraIds = Array.from(new Set(allCards.map(c => c.era))).sort((a, b) => {
      if (a === 'persistent') return -1;
      if (b === 'persistent') return 1;
      if (a === 'undated') return 1;
      if (b === 'undated') return -1;
      return a.localeCompare(b);
    });

    const leftX = 140;
    const cellW = 196;
    const cellH = 94;
    let yCursor = 0;
    let maxRight = 980;
    const eras: LineageEra[] = [];

    eraIds.forEach((eraId, idx) => {
      const eraPeople = payload.people.filter(c => c.era === eraId);
      const eraEntities = payload.entities.filter(c => c.era === eraId);

      // Group primary cards by school sorted by count descending
      const schoolGroups = new Map<string, LineageCard[]>();
      for (const p of eraPeople) {
        if (!schoolGroups.has(p.school)) schoolGroups.set(p.school, []);
        schoolGroups.get(p.school)!.push(p);
      }
      const orderedSchools = Array.from(schoolGroups.entries()).sort((a, b) => b[1].length - a[1].length);

      let col = 0;
      let row = 0;
      const topStart = yCursor + 24;

      for (const [, list] of orderedSchools) {
        for (const card of list) {
          if (col >= maxCols) {
            col = 0;
            row++;
          }
          card.x = leftX + col * cellW;
          card.y = topStart + row * cellH;
          maxRight = Math.max(maxRight, card.x + card.w + 80);
          col++;
        }
      }

      const primaryRows = eraPeople.length > 0 ? row + 1 : 0;
      let entityY = topStart + primaryRows * cellH + (primaryRows > 0 ? 10 : 0);
      let entCol = 0;
      let entRow = 0;
      for (const ent of eraEntities) {
        if (entCol >= maxCols) {
          entCol = 0;
          entRow++;
        }
        ent.x = leftX + entCol * cellW;
        ent.y = entityY + entRow * 80;
        maxRight = Math.max(maxRight, ent.x + ent.w + 80);
        entCol++;
      }

      const entityRows = eraEntities.length > 0 ? entRow + 1 : 0;
      const bandHeight = Math.max(150, primaryRows * cellH + entityRows * 80 + 52);

      const label = eraId === 'persistent'
        ? 'Permanents'
        : eraId === 'undated'
          ? 'Autres'
          : `${eraId.slice(4, 6)}/${eraId.slice(6)}`;

      const sub = eraId === 'persistent'
        ? 'Maison & Route'
        : eraId === 'undated'
          ? 'Sans date'
          : `${eraId.slice(0, 4)}`;

      const totalCount = eraPeople.length + eraEntities.length;
      eras.push({
        id: eraId,
        label,
        sub: `${sub} · ${totalCount}`,
        year: /^\d{8}$/.test(eraId) ? Number(eraId.slice(0, 4)) : 0,
        count: totalCount,
        tint: ERA_TINTS[idx % ERA_TINTS.length],
        top: yCursor,
        h: bandHeight
      });

      yCursor += bandHeight;
    });

    return {
      ...payload,
      meta: {
        ...payload.meta,
        nodeCount: allCards.length,
        eraCount: eras.length
      },
      eras,
      canvasW: maxRight,
      canvasH: Math.max(520, yCursor + 40)
    };
  }

  buildAdjacency(edges: LineageEdge[]): LineageAdjacency {
    const byFrom = new Map<string, LineageEdge[]>();
    const byTo = new Map<string, LineageEdge[]>();
    const neighbors = new Map<string, Set<string>>();
    const byFromPrimary = new Map<string, LineageEdge[]>();
    const byToPrimary = new Map<string, LineageEdge[]>();

    const primaryTypes = new Set<LineageEdge['type']>(['deshi', 'fulfills', 'certification']);

    const addMap = (m: Map<string, LineageEdge[]>, k: string, e: LineageEdge) => {
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(e);
    };
    const addNbr = (a: string, b: string) => {
      if (!neighbors.has(a)) neighbors.set(a, new Set());
      neighbors.get(a)!.add(b);
    };

    for (const e of edges) {
      addMap(byFrom, e.from, e);
      addMap(byTo, e.to, e);
      addNbr(e.from, e.to);
      addNbr(e.to, e.from);
      if (primaryTypes.has(e.type)) {
        addMap(byFromPrimary, e.from, e);
        addMap(byToPrimary, e.to, e);
      }
    }

    return { byFrom, byTo, neighbors, byFromPrimary, byToPrimary };
  }

  directNeighborhood(adj: LineageAdjacency, startId: string): { nodes: Set<string>; edges: Set<string> } {
    const nodes = new Set<string>([startId]);
    const edges = new Set<string>();
    for (const e of [...(adj.byFrom.get(startId) || []), ...(adj.byTo.get(startId) || [])]) {
      nodes.add(e.from);
      nodes.add(e.to);
      edges.add(e.id);
    }
    return { nodes, edges };
  }

  /** Dual BFS along primary temporal & dependency edges plus 1-hop context */
  fullTemporalLineage(adj: LineageAdjacency, startId: string): { nodes: Set<string>; edges: Set<string> } {
    const nodes = new Set<string>([startId]);
    const edges = new Set<string>();

    // Walk ancestors upward
    const upQueue = [startId];
    const upVisited = new Set([startId]);
    while (upQueue.length > 0) {
      const curr = upQueue.shift()!;
      for (const e of adj.byToPrimary.get(curr) || []) {
        nodes.add(e.from);
        edges.add(e.id);
        if (!upVisited.has(e.from)) {
          upVisited.add(e.from);
          upQueue.push(e.from);
        }
      }
    }

    // Walk descendants downward
    const downQueue = [startId];
    const downVisited = new Set([startId]);
    while (downQueue.length > 0) {
      const curr = downQueue.shift()!;
      for (const e of adj.byFromPrimary.get(curr) || []) {
        nodes.add(e.to);
        edges.add(e.id);
        if (!downVisited.has(e.to)) {
          downVisited.add(e.to);
          downQueue.push(e.to);
        }
      }
    }

    // Add 1-hop context around startId
    for (const e of [...(adj.byFrom.get(startId) || []), ...(adj.byTo.get(startId) || [])]) {
      nodes.add(e.from);
      nodes.add(e.to);
      edges.add(e.id);
    }

    return { nodes, edges };
  }

  /** Shortest undirected BFS path between two nodes */
  shortestLineagePath(adj: LineageAdjacency, fromId: string, toId: string): { nodes: Set<string>; edges: Set<string> } | null {
    if (fromId === toId) return { nodes: new Set([fromId]), edges: new Set() };
    const queue = [fromId];
    const prev = new Map<string, { node: string; edgeId: string } | null>([[fromId, null]]);

    while (queue.length > 0) {
      const curr = queue.shift()!;
      const incident = [...(adj.byFrom.get(curr) || []), ...(adj.byTo.get(curr) || [])];
      for (const e of incident) {
        const next = e.from === curr ? e.to : e.from;
        if (!prev.has(next)) {
          prev.set(next, { node: curr, edgeId: e.id });
          if (next === toId) {
            const pathNodes = new Set<string>();
            const pathEdges = new Set<string>();
            let cursor: string | null = toId;
            while (cursor) {
              pathNodes.add(cursor);
              const step = prev.get(cursor);
              if (step) {
                pathEdges.add(step.edgeId);
                cursor = step.node;
              } else {
                cursor = null;
              }
            }
            return { nodes: pathNodes, edges: pathEdges };
          }
          queue.push(next);
        }
      }
    }

    return null;
  }

  /**
   * Hyper-Focus Ego Timeline layout: isolates fullTemporalLineage around focusId,
   * places the focused node centered at the top ('FOCUS' band), and lays out
   * connected predecessors/successors chronologically below it.
   */
  computeHyperFocusLayout(
    payload: LineageGraphPayload,
    adj: LineageAdjacency,
    focusId: string,
    cols = 3
  ): LineageGraphPayload {
    const sub = this.fullTemporalLineage(adj, focusId);
    const allCards = [...payload.people, ...payload.entities]
      .filter(c => sub.nodes.has(c.id))
      .map(c => ({ ...c }));

    const focusCard = allCards.find(c => c.id === focusId);
    if (!focusCard) return payload;

    const cellW = 196;
    const cellH = 92;
    const canvasW = Math.max(760, 140 + cols * cellW + 80);

    // Top row: focused card centered
    focusCard.era = 'FOCUS';
    focusCard.x = Math.round((canvasW - focusCard.w) / 2);
    focusCard.y = 32;

    const eras: LineageEra[] = [
      { id: 'FOCUS', label: 'FOCUS', sub: 'Nœud cible', year: 0, count: 1, tint: '#ff7700', top: 0, h: 140 }
    ];

    const others = allCards.filter(c => c.id !== focusId);
    const eraIds = Array.from(new Set(others.map(c => c.era))).sort((a, b) => {
      if (a === 'persistent') return -1;
      if (b === 'persistent') return 1;
      if (a === 'undated') return 1;
      if (b === 'undated') return -1;
      return a.localeCompare(b);
    });

    let yCursor = 140;
    eraIds.forEach((eraId, idx) => {
      const group = others.filter(c => c.era === eraId);
      const startX = Math.max(140, Math.round((canvasW - Math.min(cols, group.length) * cellW) / 2));
      group.forEach((c, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        c.x = startX + col * cellW;
        c.y = yCursor + 24 + row * cellH;
      });
      const rows = Math.max(1, Math.ceil(group.length / cols));
      const bandH = Math.max(124, rows * cellH + 40);
      const label = eraId === 'persistent'
        ? 'Permanents'
        : eraId === 'undated'
          ? 'Autres'
          : `${eraId.slice(4, 6)}/${eraId.slice(6)}`;
      eras.push({
        id: eraId,
        label,
        sub: `${group.length} lien(s)`,
        year: /^\d{8}$/.test(eraId) ? Number(eraId.slice(0, 4)) : 0,
        count: group.length,
        tint: ERA_TINTS[(idx + 1) % ERA_TINTS.length],
        top: yCursor,
        h: bandH
      });
      yCursor += bandH;
    });

    const filteredEdges = payload.edges.filter(e => sub.edges.has(e.id));
    return {
      ...payload,
      meta: {
        ...payload.meta,
        nodeCount: allCards.length,
        edgeCount: filteredEdges.length,
        eraCount: eras.length
      },
      eras,
      people: allCards.filter(c => c.kind === 'person'),
      entities: allCards.filter(c => c.kind === 'entity'),
      edges: filteredEdges,
      canvasW,
      canvasH: Math.max(420, yCursor + 36)
    };
  }

  /** Card-boundary edge routing with upward arch for same-row & parallel bow separation */
  routeEdgePath(
    src: Pick<LineageCard, 'x' | 'y' | 'w' | 'h'>,
    tgt: Pick<LineageCard, 'x' | 'y' | 'w' | 'h'>,
    mode: 'curved' | 'orthogonal' | 'straight' = 'curved',
    parallelOffset = 0
  ): { d: string; labelX: number; labelY: number } {
    const scx = src.x + src.w / 2;
    const scy = src.y + src.h / 2;
    const tcx = tgt.x + tgt.w / 2;
    const tcy = tgt.y + tgt.h / 2;
    const dx = tcx - scx;
    const dy = tcy - scy;
    const sameRow = Math.abs(dy) < (src.h + tgt.h) * 0.55;
    const bow = parallelOffset * 16;

    let sx: number, sy: number, tx: number, ty: number;

    if (sameRow) {
      sx = dx >= 0 ? src.x + src.w : src.x;
      sy = scy;
      tx = dx >= 0 ? tgt.x : tgt.x + tgt.w;
      ty = tcy;

      if (mode === 'straight') {
        return { d: `M ${sx} ${sy} L ${tx} ${ty}`, labelX: (sx + tx) / 2, labelY: (sy + ty) / 2 - 6 };
      }

      const arcLift = -Math.min(58, Math.max(24, Math.abs(dx) * 0.14)) + bow;
      if (mode === 'orthogonal') {
        const midY = Math.min(sy, ty) + arcLift;
        return { d: `M ${sx} ${sy} L ${sx} ${midY} L ${tx} ${midY} L ${tx} ${ty}`, labelX: (sx + tx) / 2, labelY: midY - 6 };
      }

      const c1x = sx + (tx - sx) * 0.28;
      const c2x = sx + (tx - sx) * 0.72;
      const cy = Math.min(sy, ty) + arcLift;
      return { d: `M ${sx} ${sy} C ${c1x} ${cy}, ${c2x} ${cy}, ${tx} ${ty}`, labelX: (sx + tx) / 2, labelY: cy + 2 };
    }

    const down = dy >= 0;
    const spread = Math.max(-src.w * 0.3, Math.min(src.w * 0.3, dx * 0.12));
    sx = scx + spread + bow * 0.4;
    sy = down ? src.y + src.h : src.y;
    tx = tcx - spread + bow * 0.4;
    ty = down ? tgt.y : tgt.y + tgt.h;

    if (mode === 'straight') {
      return { d: `M ${sx} ${sy} L ${tx} ${ty}`, labelX: (sx + tx) / 2, labelY: (sy + ty) / 2 };
    }

    if (mode === 'orthogonal') {
      const midY = (sy + ty) / 2 + bow * 0.5;
      return { d: `M ${sx} ${sy} L ${sx} ${midY} L ${tx} ${midY} L ${tx} ${ty}`, labelX: (sx + tx) / 2, labelY: midY - 6 };
    }

    const span = Math.max(36, Math.abs(ty - sy) * 0.45);
    const c1y = down ? sy + span : sy - span;
    const c2y = down ? ty - span : ty + span;
    return {
      d: `M ${sx} ${sy} C ${sx + bow} ${c1y}, ${tx + bow} ${c2y}, ${tx} ${ty}`,
      labelX: (sx + tx) / 2 + bow * 0.6,
      labelY: (sy + ty) / 2
    };
  }
}
