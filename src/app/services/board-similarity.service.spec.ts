// src/app/services/board-similarity.service.spec.ts
import { TestBed } from '@angular/core/testing';
import { BoardSimilarityService } from './board-similarity.service';
import { ADHDPostItNote } from '../models/taskstick-graph.model';

function makeNote(partial: Partial<ADHDPostItNote>): ADHDPostItNote {
  return {
    id: partial.id || 'n-' + Math.random().toString(36).slice(2, 6),
    title: partial.title || 'Tâche test',
    content: partial.content || '',
    color: partial.color || 'yellow',
    status: partial.status || 'open',
    tags: partial.tags || [],
    position: partial.position || { x: 0, y: 0 },
    zIndex: 1,
    zoneId: partial.zoneId || '20261218',
    cognitiveLoad: 'medium',
    estimatedMinutes: 15,
    isBlocked: false,
    createdAt: partial.createdAt ?? 1000,
    updatedAt: partial.updatedAt ?? 1000,
    lineageOriginId: partial.lineageOriginId,
    rolloverCount: partial.rolloverCount
  };
}

describe('BoardSimilarityService', () => {
  let svc: BoardSimilarityService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    svc = TestBed.inject(BoardSimilarityService);
  });

  it('detects exact normalized title matches ignoring accents and casing', () => {
    const a = makeNote({ id: 'a', title: 'Réparer le vélo du garage!' });
    const b = makeNote({ id: 'b', title: 'reparer le velo du garage' });
    const res = svc.computeNoteSimilarity(a, b);
    expect(res.score).toBe(1);
    expect(res.matchKind).toBe('exact');
  });

  it('detects lineageOriginId rollover links as exact lineage matches', () => {
    const a = makeNote({ id: 'origin-1', title: 'Appeler garagiste' });
    const b = makeNote({ id: 'copy-2', title: 'Contacter garage auto', lineageOriginId: 'origin-1' });
    const res = svc.computeNoteSimilarity(a, b);
    expect(res.score).toBe(1);
    expect(res.matchKind).toBe('lineage_rollover');
  });

  it('clusters recurring rollover tasks across boards', () => {
    const all = [
      makeNote({ id: '1', title: 'Envoyer dossier impôts', zoneId: '20261210' }),
      makeNote({ id: '2', title: 'Envoyer dossier impots', zoneId: '20261212' }),
      makeNote({ id: '3', title: 'Tondre la pelouse', zoneId: 'board-home' })
    ];
    const clusters = svc.findRecurringRollovers(all, 0.72);
    expect(clusters.length).toBe(1);
    expect(clusters[0].notes.length).toBe(2);
    expect(clusters[0].boardKeys.length).toBe(2);
  });

  it('merges pair content, tags, and checklists non-destructively', () => {
    const target = makeNote({
      id: 't',
      title: 'Facture électricité',
      content: 'Étape 1: ouvrir portail',
      tags: ['maison'],
      zoneId: '20261210',
      createdAt: 100
    });
    const incoming = makeNote({
      id: 'i',
      title: 'Facture electricite',
      content: 'Étape 1: ouvrir portail\nÉtape 2: payer',
      tags: ['maison', 'urgent'],
      zoneId: '20261211',
      createdAt: 200
    });
    const patch = svc.mergeSimilarPair(target, incoming);
    expect(patch.tags).toEqual(['maison', 'urgent']);
    expect(patch.content).toContain('Étape 2: payer');
    expect(patch.lineageOriginId).toBe('t');
    expect(patch.rolloverCount).toBe(1);
  });
});
