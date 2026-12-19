// src/app/services/board-similarity.service.ts
import { Injectable } from '@angular/core';
import { ADHDPostItNote, BoardSimilarityMatch, MicroChecklistItem } from '../models/taskstick-graph.model';

const STOPWORDS = new Set([
  // FR
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'd', 'l', 'et', 'ou', 'en', 'dans',
  'sur', 'pour', 'par', 'avec', 'sans', 'sous', 'vers', 'chez', 'au', 'aux', 'ce', 'cette',
  'ces', 'mon', 'ma', 'mes', 'ton', 'ta', 'tes', 'son', 'sa', 'ses', 'ne', 'pas', 'plus',
  'que', 'qui', 'quoi', 'est', 'sont', 'etre', 'avoir', 'faire', 'il', 'elle', 'on', 'nous',
  // EN
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'by', 'from',
  'as', 'is', 'are', 'be', 'it', 'this', 'that', 'my', 'your', 'our', 'their', 'not',
  // DE
  'der', 'die', 'das', 'ein', 'eine', 'und', 'oder', 'von', 'zu', 'mit', 'auf', 'für', 'im', 'ist'
]);

const GENERIC_TAGS = new Set([
  'thème', 'theme', 'sous-tâche', 'subtask', 'pivot', 'milestone', 'jalon', 'vocal', 'action'
]);

@Injectable({ providedIn: 'root' })
export class BoardSimilarityService {

  normalizeText(text: string): string {
    return (text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/(\[\s*[x✓v ]?\s*\]\s*\([a-z]+\)\s*)+/gi, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  tokenize(text: string): Set<string> {
    const norm = this.normalizeText(text);
    const out = new Set<string>();
    for (const token of norm.split(' ')) {
      if (token.length >= 2 && !STOPWORDS.has(token)) {
        out.add(token);
      }
    }
    return out;
  }

  trigrams(text: string): Set<string> {
    const norm = this.normalizeText(text).replace(/\s+/g, ' ');
    const set = new Set<string>();
    if (norm.length < 3) {
      if (norm.length > 0) set.add(norm);
      return set;
    }
    for (let i = 0; i <= norm.length - 3; i++) {
      set.add(norm.slice(i, i + 3));
    }
    return set;
  }

  private jaccard(a: Set<string>, b: Set<string>): number {
    if (a.size === 0 || b.size === 0) return 0;
    let intersection = 0;
    for (const item of a) {
      if (b.has(item)) intersection++;
    }
    const union = a.size + b.size - intersection;
    return union === 0 ? 0 : intersection / union;
  }

  private dice(a: Set<string>, b: Set<string>): number {
    if (a.size === 0 || b.size === 0) return 0;
    let intersection = 0;
    for (const item of a) {
      if (b.has(item)) intersection++;
    }
    return (2 * intersection) / (a.size + b.size);
  }

  /**
   * Computes a composite similarity score in [0, 1] between two Post-it notes.
   * - Lineage ID match -> 1.0
   * - Exact normalized title -> 1.0
   * - Otherwise: 0.55 token Jaccard + 0.30 trigram Dice + 0.15 tag/nature overlap
   */
  computeNoteSimilarity(
    a: ADHDPostItNote,
    b: ADHDPostItNote
  ): { score: number; reasons: string[]; matchKind: BoardSimilarityMatch['matchKind'] } {
    const reasons: string[] = [];

    const originA = a.lineageOriginId || a.id;
    const originB = b.lineageOriginId || b.id;
    if (a.id !== b.id && (a.lineageOriginId || b.lineageOriginId) && originA === originB) {
      return {
        score: 1,
        reasons: ['Même origine (lineageOriginId)'],
        matchKind: 'lineage_rollover'
      };
    }

    const normA = this.normalizeText(a.title);
    const normB = this.normalizeText(b.title);
    if (normA.length > 0 && normA === normB) {
      return {
        score: 1,
        reasons: ['Titre identique (normalisé)'],
        matchKind: 'exact'
      };
    }

    const tokenScore = this.jaccard(
      this.tokenize(`${a.title} ${a.content || ''}`),
      this.tokenize(`${b.title} ${b.content || ''}`)
    );
    const trigramScore = this.dice(this.trigrams(a.title), this.trigrams(b.title));

    const tagsA = new Set((a.tags || []).map(t => this.normalizeText(t)).filter(t => t && !GENERIC_TAGS.has(t)));
    const tagsB = new Set((b.tags || []).map(t => this.normalizeText(t)).filter(t => t && !GENERIC_TAGS.has(t)));
    const tagScore = this.jaccard(tagsA, tagsB);
    const natureBonus = a.nature && b.nature && a.nature === b.nature ? 0.25 : 0;
    const metaScore = Math.min(1, tagScore * 0.8 + natureBonus);

    const score = Math.min(
      1,
      Math.round((tokenScore * 0.55 + trigramScore * 0.30 + metaScore * 0.15) * 100) / 100
    );

    if (tokenScore >= 0.35) reasons.push(`Mots communs (${Math.round(tokenScore * 100)}%)`);
    if (trigramScore >= 0.45) reasons.push(`Orthographe proche (${Math.round(trigramScore * 100)}%)`);
    if (tagScore > 0) reasons.push(`Tags partagés (${Math.round(tagScore * 100)}%)`);
    if (natureBonus > 0 && reasons.length === 0) reasons.push(`Même nature (${a.nature})`);

    const matchKind: BoardSimilarityMatch['matchKind'] =
      score >= 0.72 ? 'high_similarity' : 'tag_cluster';

    return { score, reasons, matchKind };
  }

  /**
   * Compares incoming board notes against active board notes and returns matches sorted by score desc.
   */
  compareBoards(
    activeNotes: ADHDPostItNote[],
    incomingNotes: ADHDPostItNote[],
    threshold = 0.42
  ): BoardSimilarityMatch[] {
    const matches: BoardSimilarityMatch[] = [];

    for (const incoming of incomingNotes) {
      let best: BoardSimilarityMatch | null = null;
      for (const active of activeNotes) {
        if (active.id === incoming.id) continue;
        const sim = this.computeNoteSimilarity(active, incoming);
        if (sim.score >= threshold && (!best || sim.score > best.score)) {
          best = {
            activeNote: active,
            incomingNote: incoming,
            score: sim.score,
            reasons: sim.reasons,
            matchKind: sim.matchKind
          };
        }
      }
      if (best) {
        matches.push(best);
      }
    }

    return matches.sort((x, y) => y.score - x.score);
  }

  /**
   * Clusters notes across all boards sharing lineageOriginId or similarity >= 0.72
   * to surface chronic pending tasks and duplicates.
   */
  findRecurringRollovers(
    allNotes: ADHDPostItNote[],
    threshold = 0.72
  ): Array<{
    clusterKey: string;
    canonicalTitle: string;
    notes: ADHDPostItNote[];
    maxRollover: number;
    boardKeys: string[];
    averageSimilarity: number;
  }> {
    const visited = new Set<string>();
    const clusters: Array<{
      clusterKey: string;
      canonicalTitle: string;
      notes: ADHDPostItNote[];
      maxRollover: number;
      boardKeys: string[];
      averageSimilarity: number;
    }> = [];

    for (let i = 0; i < allNotes.length; i++) {
      const seed = allNotes[i];
      if (visited.has(seed.id)) continue;

      const group: ADHDPostItNote[] = [seed];
      const scores: number[] = [];
      visited.add(seed.id);

      for (let j = i + 1; j < allNotes.length; j++) {
        const candidate = allNotes[j];
        if (visited.has(candidate.id)) continue;
        const sim = this.computeNoteSimilarity(seed, candidate);
        if (sim.score >= threshold) {
          group.push(candidate);
          scores.push(sim.score);
          visited.add(candidate.id);
        }
      }

      if (group.length >= 2) {
        const sorted = [...group].sort((a, b) => a.createdAt - b.createdAt);
        const boardKeys = Array.from(new Set(group.map(n => n.zoneId || 'unknown')));
        const maxRollover = group.reduce(
          (m, n) => Math.max(m, n.rolloverCount || 0),
          Math.max(0, group.length - 1)
        );
        const avg = scores.length > 0
          ? Math.round((scores.reduce((s, v) => s + v, 0) / scores.length) * 100) / 100
          : 1;

        clusters.push({
          clusterKey: sorted[0].lineageOriginId || sorted[0].id,
          canonicalTitle: sorted[sorted.length - 1].title,
          notes: sorted,
          maxRollover,
          boardKeys,
          averageSimilarity: avg
        });
      }
    }

    return clusters.sort((a, b) => b.notes.length - a.notes.length || b.maxRollover - a.maxRollover);
  }

  /**
   * Produces a non-destructive merge patch combining an incoming note into a target note.
   * Unions tags, unique content lines, microChecklist items, preserves earliest lineageOriginId,
   * and increments rolloverCount.
   */
  mergeSimilarPair(target: ADHDPostItNote, incoming: ADHDPostItNote): Partial<ADHDPostItNote> {
    // Merge unique content lines
    const targetLines = (target.content || '').split('\n').map(l => l.trim()).filter(Boolean);
    const incomingLines = (incoming.content || '').split('\n').map(l => l.trim()).filter(Boolean);
    const seen = new Set(targetLines.map(l => this.normalizeText(l)));
    const mergedLines = [...targetLines];

    for (const line of incomingLines) {
      const key = this.normalizeText(line);
      if (key && !seen.has(key)) {
        seen.add(key);
        mergedLines.push(line);
      }
    }

    // Union tags
    const mergedTags = Array.from(new Set([...(target.tags || []), ...(incoming.tags || [])]));

    // Union microChecklist
    const checklistMap = new Map<string, MicroChecklistItem>();
    for (const item of [...(target.microChecklist || []), ...(incoming.microChecklist || [])]) {
      const key = this.normalizeText(item.label);
      if (!checklistMap.has(key)) {
        checklistMap.set(key, { ...item });
      } else if (item.done) {
        checklistMap.get(key)!.done = true;
      }
    }

    // Earliest lineage origin ID
    const earliest = (target.createdAt <= incoming.createdAt) ? target : incoming;
    const lineageOriginId = earliest.lineageOriginId || earliest.id;

    // Combine rollover count
    const rolloverCount = Math.max(target.rolloverCount || 0, incoming.rolloverCount || 0) +
      (target.zoneId !== incoming.zoneId ? 1 : 0);

    return {
      content: mergedLines.join('\n'),
      tags: mergedTags,
      microChecklist: checklistMap.size > 0 ? Array.from(checklistMap.values()) : undefined,
      lineageOriginId,
      rolloverCount,
      estimatedMinutes: Math.max(target.estimatedMinutes || 0, incoming.estimatedMinutes || 0),
      ramCheckpoint: target.ramCheckpoint || incoming.ramCheckpoint,
      aiSuggestion: target.aiSuggestion || incoming.aiSuggestion,
      updatedAt: Date.now()
    };
  }
}
