// src/app/services/lineage-kg-builder.service.spec.ts
import { TestBed } from '@angular/core/testing';
import { LineageKgBuilderService } from './lineage-kg-builder.service';
import { ADHDPostItNote, BoardMeta, PostItEdge } from '../models/taskstick-graph.model';

function note(id: string, title: string, zoneId: string, extra: Partial<ADHDPostItNote> = {}): ADHDPostItNote {
  return {
    id,
    title,
    color: 'yellow',
    status: 'open',
    tags: [],
    position: { x: 0, y: 0 },
    zIndex: 1,
    zoneId,
    cognitiveLoad: 'medium',
    estimatedMinutes: 15,
    isBlocked: false,
    createdAt: 1000,
    updatedAt: 1000,
    ...extra
  };
}

describe('LineageKgBuilderService', () => {
  let svc: LineageKgBuilderService;
  const boards: BoardMeta[] = [
    { id: 'board-home', kind: 'persistent', title: 'Maison', icon: '🏠', updatedAt: 0 }
  ];

  beforeEach(() => {
    TestBed.configureTestingModule({});
    svc = TestBed.inject(LineageKgBuilderService);
  });

  it('builds chronological eras and rollover deshi lineage edges', () => {
    const notes = [
      note('n1', 'Changer filtre eau', '20261201', { tags: ['maison'] }),
      note('n2', 'Changer filtre eau', '20261203', { lineageOriginId: 'n1', rolloverCount: 1, tags: ['maison'] }),
      note('n3', 'Installer détecteur fumée', 'board-home', { tags: ['maison'] })
    ];
    const edges: PostItEdge[] = [
      { id: 'e1', sourceId: 'n2', targetId: 'n3', type: 'depends_on' }
    ];

    const payload = svc.buildGraph(notes, edges, boards);
    expect(payload.eras.length).toBeGreaterThanOrEqual(3);
    expect(payload.edges.some(e => e.type === 'deshi' && e.from === 'n1' && e.to === 'n2')).toBeTrue();

    const adj = svc.buildAdjacency(payload.edges);
    const chain = svc.fullTemporalLineage(adj, 'n1');
    expect(chain.nodes.has('n2')).toBeTrue();
    expect(chain.nodes.has('n3')).toBeTrue();

    const shortest = svc.shortestLineagePath(adj, 'n1', 'n3');
    expect(shortest).not.toBeNull();
    expect(shortest!.nodes.has('n2')).toBeTrue();
  });

  it('routes curved, orthogonal, and straight edge paths cleanly', () => {
    const a = { x: 100, y: 100, w: 176, h: 78 };
    const b = { x: 320, y: 100, w: 176, h: 78 };
    expect(svc.routeEdgePath(a, b, 'curved').d).toContain('C ');
    expect(svc.routeEdgePath(a, b, 'orthogonal').d).toContain('L ');
    expect(svc.routeEdgePath(a, b, 'straight').d).toContain('M ');
  });

  it('computes Hyper-Focus Ego Timeline layout with top FOCUS era band', () => {
    const notes = [
      note('n1', 'Changer filtre eau', '20261201', { tags: ['maison'] }),
      note('n2', 'Changer filtre eau', '20261203', { lineageOriginId: 'n1', rolloverCount: 1, tags: ['maison'] }),
      note('n3', 'Autre sujet isolé', '20261204', { tags: ['travail'] })
    ];
    const payload = svc.buildGraph(notes, [], boards);
    const adj = svc.buildAdjacency(payload.edges);
    const ego = svc.computeHyperFocusLayout(payload, adj, 'n1', 3);

    expect(ego.eras[0].id).toBe('FOCUS');
    expect(ego.people.some(c => c.id === 'n1')).toBeTrue();
    expect(ego.people.some(c => c.id === 'n2')).toBeTrue();
    expect(ego.people.some(c => c.id === 'n3')).toBeFalse();
  });
});
