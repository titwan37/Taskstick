// src/app/services/stream-unifier.service.spec.ts
import { TestBed } from '@angular/core/testing';
import { StreamUnifierService } from './stream-unifier.service';
import { StorageMigrationAdapter } from './storage-migration.adapter';
import { TaskstickDbService } from './taskstick-db.service';
import { ADHDPostItNote } from '../models/taskstick-graph.model';

function rawNote(id: string, title: string, zoneId: string, extra: Partial<ADHDPostItNote> = {}): ADHDPostItNote {
  return {
    id,
    title,
    content: '',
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

describe('StreamUnifierService', () => {
  let svc: StreamUnifierService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        StreamUnifierService,
        StorageMigrationAdapter,
        { provide: TaskstickDbService, useValue: {} }
      ]
    });
    svc = TestBed.inject(StreamUnifierService);
  });

  it('sanitizes legacy prefixes/suffixes and categorizes Swiss/FR business streams accurately', () => {
    const n1 = svc.sanitizeLegacyNote(
      rawNote('1', 'task: (yellow) Betreibungsamt Auszug', '20261113', { status: 'done_check' })
    );
    expect(n1.title).toBe('Betreibungsamt Auszug');
    expect(n1.status).toBe('done_check');
    expect(n1.businessStream).toBe('legal_admin');

    const n2 = svc.sanitizeLegacyNote(
      rawNote('2', '[ ] (pink) Reparer Scooter', '20261113')
    );
    expect(n2.title).toBe('Reparer Scooter');
    expect(n2.color).toBe('pink');
    expect(n2.businessStream).toBe('home_maintenance');

    const n3 = svc.sanitizeLegacyNote(
      rawNote('3', '[ ] (yellow) FreeConsultation sous-tâche thème', '20261113')
    );
    expect(n3.title).toBe('FreeConsultation');
    expect(n3.nature).toBe('action');
    expect(n3.tags).toContain('sous-tâche');
    expect(n3.tags).not.toContain('thème');

    const n4 = svc.sanitizeLegacyNote(rawNote('4', 'brickForge, CodBot', '20261113'));
    expect(n4.businessStream).toBe('tech_projects');

    const n5 = svc.sanitizeLegacyNote(rawNote('5', '[ ] (yellow) Creer une portefolio', '20261113'));
    expect(n5.businessStream).toBe('career_jobs');
  });

  it('replays multiple historical dates chronologically into one canonical Master Board with monotonic completion', () => {
    const notes: ADHDPostItNote[] = [
      rawNote('may-1', '[ ] (yellow) Betreibungsamt Auszug', '20260512', { status: 'open', content: 'Demander extrait' }),
      rawNote('jun-1', '[ ] (yellow) Lettre à Mr Groth', '20260601', { status: 'open' }),
      rawNote('nov-1', 'task: (yellow) Betreibungsamt Auszug', '20261113', { status: 'done_check', content: 'Reçu par courrier' }),
      rawNote('nov-2', '[ ] (yellow) Relancer Mr Groth dossier', '20261120', { status: 'open' })
    ];

    const { preview, masterNotes, masterEdges, masterZones } = svc.buildUnifiedMasterGraph(notes, []);

    expect(preview.sourceBoardCount).toBe(4);
    expect(preview.duplicatesMerged).toBe(1);
    expect(masterNotes.length).toBe(3);

    const betreibung = masterNotes.find(n => n.title === 'Betreibungsamt Auszug')!;
    expect(betreibung.status).toBe('done_check');
    expect(betreibung.firstSeenDate).toBe('20260512');
    expect(betreibung.lastTouchedDate).toBe('20261113');
    expect(betreibung.evolutionLog?.length).toBe(2);
    expect(betreibung.content).toContain('Demander extrait');
    expect(betreibung.content).toContain('Reçu par courrier');

    // Logical filiation inferred between Lettre à Mr Groth and Relancer Mr Groth dossier
    const groth1 = masterNotes.find(n => n.title === 'Lettre à Mr Groth')!;
    const groth2 = masterNotes.find(n => n.title === 'Relancer Mr Groth dossier')!;
    expect(masterEdges.some(e => e.sourceId === groth1.id && e.targetId === groth2.id)).toBeTrue();
    expect(masterZones.length).toBeGreaterThanOrEqual(1);
  });

  it('finds logical lineage continuation parent for newly dictated driving tasks', () => {
    const existing = [
      svc.sanitizeLegacyNote(rawNote('g1', 'Lettre à Mr Groth', 'board-master')),
      svc.sanitizeLegacyNote(rawNote('s1', 'Reparer Scooter', 'board-master'))
    ];

    const match = svc.findBestLineageParent(
      { title: 'Appeler Mr Groth pour suivi lettre', businessStream: 'legal_admin' },
      existing
    );
    expect(match).not.toBeNull();
    expect(match!.match.id).toBe('g1');
    expect(match!.relation).toBe('continuation');
  });

  it('generates stream-specific 3-step issue resolution scripts for driving TTS', () => {
    const adminTask = svc.sanitizeLegacyNote(rawNote('a1', 'Strassenverkehrsamt', 'board-master', { rolloverCount: 3 }));
    const sol = svc.generateStreamIssueResolution(adminTask);
    expect(sol.stream.id).toBe('legal_admin');
    expect(sol.steps.length).toBe(3);
    expect(sol.spokenScript).toContain('Admin & Juridique');
  });
});
