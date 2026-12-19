// src/app/services/board-sync.service.ts
import { Injectable, inject, signal } from '@angular/core';
import { TaskstickDbService } from './taskstick-db.service';
import { TaskstickStoreService } from './taskstick-store.service';
import {
  ADHDPostItNote,
  BoardMeta,
  KbFact,
  PostItEdge,
  TaskstickSyncBundle,
  UserKnowledgeBase,
  WhiteboardZone
} from '../models/taskstick-graph.model';

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

const DEFAULT_SYNC_ENDPOINT = 'http://127.0.0.1:8787';
const SYNC_URL_STORAGE_KEY = 'taskstick_sync_endpoint';
const DEVICE_ID_STORAGE_KEY = 'taskstick_device_id';
const PROFILE_STORAGE_KEY = 'taskstick_user_kb_profile';

@Injectable({ providedIn: 'root' })
export class BoardSyncService {
  private db = inject(TaskstickDbService);
  private store = inject(TaskstickStoreService);

  readonly syncEndpoint = signal<string>(this.loadSyncEndpoint());
  readonly syncStatus = signal<SyncStatus>('idle');
  readonly lastSyncedAt = signal<number | null>(null);
  readonly lastError = signal<string | null>(null);
  readonly deviceId: string = this.loadOrCreateDeviceId();

  private loadSyncEndpoint(): string {
    if (typeof localStorage === 'undefined') return DEFAULT_SYNC_ENDPOINT;
    try {
      return localStorage.getItem(SYNC_URL_STORAGE_KEY) || DEFAULT_SYNC_ENDPOINT;
    } catch {
      return DEFAULT_SYNC_ENDPOINT;
    }
  }

  private loadOrCreateDeviceId(): string {
    if (typeof localStorage === 'undefined') return 'device-ssr';
    try {
      let id = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (!id) {
        id = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        localStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
      }
      return id;
    } catch {
      return 'device-anon';
    }
  }

  setSyncEndpoint(url: string): void {
    const clean = (url || DEFAULT_SYNC_ENDPOINT).trim().replace(/\/$/, '');
    this.syncEndpoint.set(clean);
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(SYNC_URL_STORAGE_KEY, clean);
      } catch {
        // ignore storage errors
      }
    }
  }

  private loadKbProfile(): UserKnowledgeBase['profile'] {
    const fallback: UserKnowledgeBase['profile'] = {
      role: '',
      tonePreferences: [],
      languages: ['FR', 'EN']
    };
    if (typeof localStorage === 'undefined') return fallback;
    try {
      const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
      return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
    } catch {
      return fallback;
    }
  }

  /** Builds a portable full-vault bundle from IndexedDB */
  async buildLocalBundle(): Promise<TaskstickSyncBundle> {
    const [boards, notes, edges, zones, facts, tombstones] = await Promise.all([
      this.db.boards?.toArray() ?? Promise.resolve([]),
      this.db.notes.toArray(),
      this.db.edges.toArray(),
      this.db.zones.toArray(),
      this.db.userKb?.toArray() ?? Promise.resolve([]),
      this.db.tombstones?.toArray() ?? Promise.resolve([])
    ]);

    return {
      version: 3,
      deviceId: this.deviceId,
      syncedAt: Date.now(),
      boards,
      notes,
      edges,
      zones,
      userKb: {
        profile: this.loadKbProfile(),
        facts
      },
      deletedIds: tombstones.map(t => t.id)
    };
  }

  /** Deterministic Last-Write-Wins merge between local Dexie and a remote/imported bundle */
  private async applyMergedBundle(remote: TaskstickSyncBundle): Promise<void> {
    const local = await this.buildLocalBundle();
    const deletedSet = new Set<string>([
      ...(local.deletedIds || []),
      ...(remote.deletedIds || [])
    ]);

    const mergeByTime = <T extends { id: string; updatedAt?: number }>(a: T[], b: T[]): T[] => {
      const map = new Map<string, T>();
      for (const item of a) {
        if (!item?.id || deletedSet.has(item.id)) continue;
        map.set(item.id, item);
      }
      for (const item of b) {
        if (!item?.id || deletedSet.has(item.id)) continue;
        const prev = map.get(item.id);
        if (!prev || Number(item.updatedAt || 0) >= Number(prev.updatedAt || 0)) {
          map.set(item.id, item);
        }
      }
      return Array.from(map.values());
    };

    const mergedBoards: BoardMeta[] = mergeByTime(local.boards, remote.boards || []);
    const mergedNotes: ADHDPostItNote[] = mergeByTime(local.notes, remote.notes || []);
    const mergedZones: WhiteboardZone[] = Array.from(
      new Map(
        [...local.zones, ...(remote.zones || [])]
          .filter(z => z?.id && !deletedSet.has(z.id))
          .map(z => [z.id, z])
      ).values()
    );
    const mergedEdges: PostItEdge[] = Array.from(
      new Map(
        [...local.edges, ...(remote.edges || [])]
          .filter(e => e?.id && !deletedSet.has(e.id) && !deletedSet.has(e.sourceId) && !deletedSet.has(e.targetId))
          .map(e => [e.id, e])
      ).values()
    );

    const factMap = new Map<string, KbFact>();
    for (const f of [...(local.userKb?.facts || []), ...(remote.userKb?.facts || [])]) {
      if (!f?.id || deletedSet.has(f.id)) continue;
      const prev = factMap.get(f.id);
      if (!prev || String(f.updatedAt || '') >= String(prev.updatedAt || '')) {
        factMap.set(f.id, f);
      }
    }

    const now = Date.now();
    await this.db.boards?.clear();
    if (mergedBoards.length > 0) await this.db.boards?.bulkPut(mergedBoards);

    await this.db.notes.clear();
    if (mergedNotes.length > 0) await this.db.notes.bulkPut(mergedNotes);

    await this.db.edges.clear();
    if (mergedEdges.length > 0) await this.db.edges.bulkPut(mergedEdges);

    await this.db.zones.clear();
    if (mergedZones.length > 0) await this.db.zones.bulkPut(mergedZones);

    await this.db.userKb?.clear();
    const mergedFacts = Array.from(factMap.values());
    if (mergedFacts.length > 0) await this.db.userKb?.bulkPut(mergedFacts);

    if (remote.userKb?.profile?.role && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(remote.userKb.profile));
      } catch {
        // ignore
      }
    }

    if (this.db.tombstones && deletedSet.size > 0) {
      await this.db.tombstones.bulkPut(
        Array.from(deletedSet).slice(-5000).map(id => ({ id, deletedAt: now }))
      );
    }

    await this.store.reloadAfterSync();
  }

  /** Probes /api/sync/health quickly to see if relay is reachable */
  async checkHealth(): Promise<boolean> {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(`${this.syncEndpoint()}/api/sync/health`, { signal: controller.signal });
      clearTimeout(t);
      if (res.ok) {
        this.syncStatus.set('idle');
        this.lastError.set(null);
        return true;
      }
    } catch {
      // offline
    }
    this.syncStatus.set('offline');
    return false;
  }

  /** Performs bidirectional LWW delta sync against tools/sync-server.mjs */
  async syncNow(): Promise<{ ok: boolean; notesCount: number; message: string }> {
    this.syncStatus.set('syncing');
    this.lastError.set(null);
    try {
      const localBundle = await this.buildLocalBundle();
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 5000);

      const res = await fetch(`${this.syncEndpoint()}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(localBundle),
        signal: controller.signal
      });
      clearTimeout(t);

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const mergedRemote: TaskstickSyncBundle = await res.json();
      await this.applyMergedBundle(mergedRemote);

      this.syncStatus.set('synced');
      this.lastSyncedAt.set(Date.now());
      return {
        ok: true,
        notesCount: mergedRemote.notes?.length || 0,
        message: `Synchronisé (${mergedRemote.notes?.length || 0} notes, ${mergedRemote.boards?.length || 0} tableaux)`
      };
    } catch (err: any) {
      const msg = err?.name === 'AbortError'
        ? 'Relais sync injoignable (mode hors-ligne actif)'
        : (err?.message || 'Erreur de synchronisation');
      this.syncStatus.set('offline');
      this.lastError.set(msg);
      return { ok: false, notesCount: this.store.notes().length, message: msg };
    }
  }

  /** Exports full vault via native Web Share API on mobile or file download fallback */
  async shareOrExportFullVault(): Promise<string> {
    const bundle = await this.buildLocalBundle();
    const json = JSON.stringify(bundle, null, 2);
    const filename = `taskstick-vault-${new Date().toISOString().slice(0, 10)}.json`;
    const file = typeof File !== 'undefined'
      ? new File([json], filename, { type: 'application/json' })
      : null;

    if (file && typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({
          title: 'Taskstick Vault',
          text: `Export complet Taskstick (${bundle.notes.length} notes)`,
          files: [file]
        });
        return `Vault partagé (${bundle.notes.length} notes)`;
      } catch {
        // User cancelled or share unsupported -> fallback download
      }
    }

    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    return `Vault téléchargé : ${filename}`;
  }

  /** Imports and LWW-merges a full vault JSON file */
  async importFullVaultFromFile(file: File): Promise<{ notes: number; boards: number }> {
    const raw = await file.text();
    const parsed = JSON.parse(raw) as Partial<TaskstickSyncBundle>;
    if (!Array.isArray(parsed.notes)) {
      throw new Error('Format de fichier Taskstick Vault invalide');
    }
    const normalized: TaskstickSyncBundle = {
      version: 3,
      deviceId: parsed.deviceId || 'imported-file',
      syncedAt: parsed.syncedAt || Date.now(),
      boards: parsed.boards || [],
      notes: parsed.notes,
      edges: parsed.edges || [],
      zones: parsed.zones || [],
      userKb: parsed.userKb || { profile: { role: '', tonePreferences: [], languages: ['FR', 'EN'] }, facts: [] },
      deletedIds: parsed.deletedIds || []
    };
    await this.applyMergedBundle(normalized);
    this.lastSyncedAt.set(Date.now());
    this.syncStatus.set('synced');
    return { notes: normalized.notes.length, boards: normalized.boards.length };
  }
}
