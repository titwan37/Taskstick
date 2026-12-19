// src/app/services/taskstick-db.service.ts
import { Injectable } from '@angular/core';
import Dexie, { Table } from 'dexie';
import {
  ADHDPostItNote,
  PostItEdge,
  NoteCluster,
  WhiteboardZone,
  BoardMeta,
  KbFact,
  VoiceSessionRecord
} from '../models/taskstick-graph.model';

export interface JournalRecord {
  dateKey: string;      // yyyyMMdd
  rawMmd: string;       // original text
  syncedAt: number;     // timestamp
}

export interface TombstoneRecord {
  id: string;
  deletedAt: number;
}

@Injectable({ providedIn: 'root' })
export class TaskstickDbService extends Dexie {
  notes!: Table<ADHDPostItNote, string>;
  edges!: Table<PostItEdge, string>;
  clusters!: Table<NoteCluster, string>;
  zones!: Table<WhiteboardZone, string>;
  journals!: Table<JournalRecord, string>;
  boards!: Table<BoardMeta, string>;
  userKb!: Table<KbFact, string>;
  voiceSessions!: Table<VoiceSessionRecord, string>;
  tombstones!: Table<TombstoneRecord, string>;

  constructor() {
    super('TaskstickDB');

    // Schema version 1 (kept untouched for safe IndexedDB upgrade)
    this.version(1).stores({
      notes: 'id, color, status, clusterId, zoneId, updatedAt',
      edges: 'id, sourceId, targetId, type',
      clusters: 'id',
      zones: 'id, label',
      journals: 'dateKey, syncedAt'
    });

    // Schema version 2 (Taskstick v3: lineage, boards, userKb, voiceSessions, tombstones)
    this.version(2).stores({
      notes: 'id, color, status, clusterId, zoneId, lineageOriginId, updatedAt',
      edges: 'id, sourceId, targetId, type',
      clusters: 'id',
      zones: 'id, label, boardId',
      journals: 'dateKey, syncedAt',
      boards: 'id, kind, updatedAt',
      userKb: 'id, category, updatedAt',
      voiceSessions: 'id, boardId, createdAt',
      tombstones: 'id, deletedAt'
    });
  }
}
