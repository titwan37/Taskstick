// src/app/services/personal-coach.service.spec.ts
import { TestBed } from '@angular/core/testing';
import { PersonalCoachService, fnv1aHash } from './personal-coach.service';
import { TaskstickDbService } from './taskstick-db.service';
import { TaskstickStoreService } from './taskstick-store.service';
import { SpeakerSegment } from '../models/taskstick-graph.model';

describe('PersonalCoachService', () => {
  let svc: PersonalCoachService;

  beforeEach(() => {
    const mockDb = {
      notes: {
        put: jasmine.createSpy('put').and.returnValue(Promise.resolve()),
        bulkPut: jasmine.createSpy('bulkPut').and.returnValue(Promise.resolve()),
        toArray: jasmine.createSpy('toArray').and.returnValue(Promise.resolve([])),
        where: jasmine.createSpy('where').and.returnValue({ equals: () => ({ toArray: () => Promise.resolve([]) }) })
      },
      edges: { toArray: jasmine.createSpy('toArray').and.returnValue(Promise.resolve([])) },
      clusters: { toArray: jasmine.createSpy('toArray').and.returnValue(Promise.resolve([])) },
      zones: { toArray: jasmine.createSpy('toArray').and.returnValue(Promise.resolve([])) },
      boards: {
        put: jasmine.createSpy('put').and.returnValue(Promise.resolve()),
        bulkPut: jasmine.createSpy('bulkPut').and.returnValue(Promise.resolve()),
        toArray: jasmine.createSpy('toArray').and.returnValue(Promise.resolve([]))
      },
      userKb: {
        put: jasmine.createSpy('put').and.returnValue(Promise.resolve()),
        delete: jasmine.createSpy('delete').and.returnValue(Promise.resolve()),
        toArray: jasmine.createSpy('toArray').and.returnValue(Promise.resolve([]))
      },
      voiceSessions: {
        put: jasmine.createSpy('put').and.returnValue(Promise.resolve()),
        toArray: jasmine.createSpy('toArray').and.returnValue(Promise.resolve([]))
      },
      tombstones: {
        put: jasmine.createSpy('put').and.returnValue(Promise.resolve()),
        bulkPut: jasmine.createSpy('bulkPut').and.returnValue(Promise.resolve()),
        toArray: jasmine.createSpy('toArray').and.returnValue(Promise.resolve([]))
      }
    };

    TestBed.configureTestingModule({
      providers: [
        PersonalCoachService,
        TaskstickStoreService,
        { provide: TaskstickDbService, useValue: mockDb }
      ]
    });
    svc = TestBed.inject(PersonalCoachService);
  });

  it('produces deterministic FNV-1a hashes', () => {
    expect(fnv1aHash('taskstick')).toBe(fnv1aHash('taskstick'));
    expect(fnv1aHash('taskstick')).not.toBe(fnv1aHash('taskstick3'));
    expect(fnv1aHash('abc').length).toBe(16);
  });

  it('consolidates diarized speaker segments into Handover Markdown and action patches', () => {
    const segments: SpeakerSegment[] = [
      {
        id: 's1',
        speaker: 'Moi',
        transcript: 'Il faut appeler le plombier demain matin urgent',
        startMs: 0,
        durationMs: 2500,
        rms: 0.08,
        pitchHz: 132,
        emphasis: true,
        nodeUsed: 'test'
      },
      {
        id: 's2',
        speaker: 'Famille',
        transcript: 'Merci de prendre aussi du pain',
        startMs: 4000,
        durationMs: 1800,
        rms: 0.03,
        pitchHz: 220,
        emphasis: false,
        nodeUsed: 'test'
      }
    ];

    const res = svc.consolidateSessionOffline(segments, 'board-home', 'human_handover', 'Point Maison');
    expect(res.patches.length).toBe(2);
    expect(res.markdown).toContain('> [!IMPORTANT] **Moi**');
    expect(res.markdown).toContain('**Famille**');
    expect(res.markdown).toContain('## Transcription Diarisée');
  });

  it('exports Markdown-publisher compatible user_kb.json schema', () => {
    const json = JSON.parse(svc.exportUserKbJson());
    expect(json.profile).toBeDefined();
    expect(Array.isArray(json.profile.tone_preferences)).toBeTrue();
    expect(Array.isArray(json.facts)).toBeTrue();
  });
});
