// src/app/models/taskstick-graph.model.ts
import { MultiLanguageContent } from '../editor/editor.component';
import { PostItNote, PostItColor, PostItStatus, Coordinates2D, NoteCluster, WhiteboardZone } from './postit.model';

export * from './postit.model';

export type RelationType = 'depends_on' | 'constrains' | 'synergy' | 'parent_of';
export type CognitiveLoad = 'low' | 'medium' | 'high';

export interface PostItEdge {
  id: string;
  sourceId: string;       // Source note ID (e.g. prerequisite)
  targetId: string;       // Target note ID (dependent note)
  type: RelationType;
  label?: Partial<MultiLanguageContent>;
}

export type WorkspaceZoneType = 'wall' | 'tasks' | 'lineage' | 'coach' | 'dashboard' | 'legacy_studio';
export type BoardKind = 'persistent' | 'daily';

export type BusinessStreamId =
  | 'legal_admin'
  | 'career_jobs'
  | 'tech_projects'
  | 'home_maintenance'
  | 'road_errands'
  | 'inbox_general';

export interface BusinessStreamMeta {
  id: BusinessStreamId;
  label: string;
  shortLabel: string;
  icon: string;
  color: PostItColor;
  hex: string;
}

export interface TaskEvolutionEntry {
  dateKey: string;
  title: string;
  status: PostItStatus;
}

export interface UnificationPreviewReport {
  sourceBoardCount: number;
  rawNoteCount: number;
  canonicalNoteCount: number;
  duplicatesMerged: number;
  openCount: number;
  completedCount: number;
  inferredFiliations: number;
  byStream: Record<BusinessStreamId, number>;
  sampleEvolutions: Array<{
    title: string;
    dates: string[];
    finalStatus: PostItStatus;
    stream: BusinessStreamId;
  }>;
}

export interface BoardMeta {
  id: string;
  kind: BoardKind;
  title: string;
  icon: string;
  colorCode?: string;
  updatedAt: number;
}

export interface BoardSimilarityMatch {
  activeNote: ADHDPostItNote;
  incomingNote: ADHDPostItNote;
  score: number;
  reasons: string[];
  matchKind: 'exact' | 'high_similarity' | 'lineage_rollover' | 'tag_cluster';
}

export interface KbFact {
  id: string;
  category: 'admin' | 'project' | 'home' | 'style' | 'contact';
  content: string;
  sourceDoc: string;
  updatedAt: string;
}

export interface UserKnowledgeBase {
  profile: {
    role: string;
    tonePreferences: string[];
    languages: string[];
  };
  facts: KbFact[];
}

export interface SpeakerSegment {
  id: string;
  speaker: string;
  transcript: string;
  startMs: number;
  durationMs: number;
  rms: number;
  pitchHz?: number;
  emphasis: boolean;
  nodeUsed: string;
}

export interface VoiceSessionRecord {
  id: string;
  boardId: string;
  title: string;
  createdAt: number;
  segments: SpeakerSegment[];
  consolidatedMarkdown?: string;
  needsDeepReconsolidation?: boolean;
}

export interface TaskstickSyncBundle {
  version: 3;
  deviceId: string;
  syncedAt: number;
  boards: BoardMeta[];
  notes: ADHDPostItNote[];
  edges: PostItEdge[];
  zones: WhiteboardZone[];
  userKb: UserKnowledgeBase;
  deletedIds?: string[];
}

export interface ADHDPostItNote extends PostItNote {
  /** Multilingual titles & notes for FR / EN / DE */
  translations?: Partial<MultiLanguageContent>;

  /** Executive function cognitive attributes */
  cognitiveLoad: CognitiveLoad;
  estimatedMinutes: number;       // Time-boxing duration (e.g. 15, 30, 45, 60)
  isBlocked: boolean;             // Computed dynamically by DAG solver

  /** Cross-day continuity & voice diarization lineage */
  lineageOriginId?: string;
  rolloverCount?: number;
  speakerTag?: string;

  /** Living Master Board stream & chronological evolution */
  businessStream?: BusinessStreamId;
  firstSeenDate?: string;
  lastTouchedDate?: string;
  completedAt?: number;
  evolutionLog?: TaskEvolutionEntry[];

  /** AuDHD Actuation & Bottleneck Intelligence */
  enemy?: ParalysisEnemy;
  ramCheckpoint?: string;               // "Where I left off + next keystroke"
  microChecklist?: MicroChecklistItem[]; // 2-3 inline steps right on the post-it
  downstreamUnlockCount?: number;       // Computed transitive bottleneck weight

  /** Optional weekly agenda time slot */
  scheduledSlot?: {
    dayOfWeek: 1 | 2 | 3 | 4 | 5 | 6 | 7; // Monday to Sunday
    startHour: number;                     // e.g. 9.5 for 09:30
    durationMinutes: number;
    /** Google Calendar Sync Metadata */
    googleEventId?: string;
    calendarId?: string;
    lastSyncedAt?: number;
  };
}

export interface GraphStats {
  totalNotes: number;
  openCount: number;
  doneCrossCount: number;
  doneCheckCount: number;
  blockedCount: number;
  completionPercentage: number;
  byColor: Record<PostItColor, number>;
}

export interface IdeationWallSnapshot {
  version: 1;
  app: 'Taskstick';
  exportedAt: number;
  dateKey: string;
  notes: ADHDPostItNote[];
  edges: PostItEdge[];
  clusters: NoteCluster[];
  zones: WhiteboardZone[];
}

// src/app/models/taskstick-graph.model.ts
export type ParalysisEnemyType =
  | 'AMBIGUITY_FOG'       // 🌫️ Flou / Décision manquante
  | 'MONOLITH_OVERWHELM'  // 🏔️ Monolithe trop massif
  | 'PERFECTIONISM_TRAP'  // 🌀 Piège de perfectionnisme
  | 'EXTERNAL_GATE'       // ⏳ Attente externe / Tiers
  | 'RAM_OVERFLOW';       // 🧠 Surcharge mémoire de travail

export interface ParalysisEnemy {
  type: ParalysisEnemyType;
  label: string;          // e.g. "API schema undecided"
  ignitionStep: string;   // <= 2 min physical starter action
}

export interface MicroChecklistItem {
  id: string;
  label: string;
  done: boolean;
}