// src/app/ideation-wall/board-fusion-modal.component.ts
import { Component, EventEmitter, Output, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TaskstickStoreService } from '../services/taskstick-store.service';
import { BoardSimilarityService } from '../services/board-similarity.service';
import { BoardSyncService } from '../services/board-sync.service';
import { BUSINESS_STREAMS } from '../services/stream-unifier.service';
import {
  ADHDPostItNote,
  BoardSimilarityMatch,
  IdeationWallSnapshot,
  UnificationPreviewReport
} from '../models/taskstick-graph.model';

@Component({
  selector: 'app-board-fusion-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  styleUrl: './board-fusion-modal.css',
  template: `
    <div class="fusion-backdrop" (click)="close.emit()">
      <div class="fusion-modal" (click)="$event.stopPropagation()">
        <div class="fusion-header">
          <div>
            <div class="fusion-title">🌐 Unification, Tableaux & Sync</div>
            <div class="fusion-sub">
              Actif : <strong>{{ formatKey(store.selectedDateKey()) }}</strong> ({{ store.notes().length }} Post-it)
            </div>
          </div>
          <button type="button" class="close-btn" (click)="close.emit()">✕</button>
        </div>

        <div class="tab-bar">
          <button type="button" class="tab-btn" [class.active]="activeTab === 'unify'" (click)="openUnifyTab()">
            🌐 Unifier Tout
          </button>
          <button type="button" class="tab-btn" [class.active]="activeTab === 'merge'" (click)="activeTab = 'merge'">
            🔀 Fusion Sélective
          </button>
          <button type="button" class="tab-btn" [class.active]="activeTab === 'similar'" (click)="openSimilarTab()">
            🔍 Doublons ({{ recurringClusters().length }})
          </button>
          <button type="button" class="tab-btn" [class.active]="activeTab === 'sync'" (click)="activeTab = 'sync'">
            🔄 Sync Mobile
          </button>
        </div>

        <div class="fusion-body">
          <!-- TAB 0: 1-CLICK LIVING MASTER BOARD UNIFIER -->
          <ng-container *ngIf="activeTab === 'unify'">
            <div class="card-box" *ngIf="unifyPreview() as up">
              <div class="card-label">
                🌐 Consolidation Chronologique en 1 Tableau Maître Vivant
              </div>
              <div style="font-size:12px; color:#cbd5e1; line-height:1.45;">
                Rejoue vos <strong>{{ up.sourceBoardCount }}</strong> journaux historiques du plus ancien au plus récent, nettoie les préfixes <code>task: (yellow)</code> / <code>[ ]</code>, fusionne les évolutions d'une même tâche, préserve les tâches achevées ✓ et organise par flux métier. Vos archives quotidiennes restent intactes.
              </div>

              <div class="row-inline" style="gap:10px;">
                <span class="status-pill">{{ up.rawNoteCount }} cartes brutes → <strong>{{ up.canonicalNoteCount }} uniques</strong></span>
                <span class="status-pill synced">−{{ up.duplicatesMerged }} doublons fusionnés</span>
                <span class="status-pill">⭕ {{ up.openCount }} en cours · ✓ {{ up.completedCount }} faites</span>
                <span class="status-pill">🔗 +{{ up.inferredFiliations }} filiations</span>
              </div>

              <div class="row-inline" style="gap:6px;">
                <ng-container *ngFor="let s of streams">
                  <span class="sim-badge" *ngIf="up.byStream[s.id] > 0">
                    {{ s.icon }} {{ s.shortLabel }}: {{ up.byStream[s.id] }}
                  </span>
                </ng-container>
              </div>

              <div class="preview-list" *ngIf="up.sampleEvolutions.length > 0" style="max-height:150px;">
                <div *ngFor="let ev of up.sampleEvolutions" class="preview-row">
                  <span class="preview-title">
                    {{ ev.finalStatus === 'done_check' || ev.finalStatus === 'done_cross' ? '✓' : '⭕' }}
                    <strong>{{ ev.title }}</strong>
                  </span>
                  <span class="sim-badge">{{ ev.dates.length }} dates suivies</span>
                </div>
              </div>

              <div class="row-inline">
                <button
                  type="button"
                  class="op-btn primary"
                  style="flex:1;"
                  [disabled]="up.rawNoteCount === 0"
                  (click)="runFullMasterUnification()">
                  🚀 Unifier tout l'Historique dans le Tableau Maître
                </button>
              </div>
            </div>

            <div class="card-box">
              <div class="card-label">🧼 Nettoyage & Catégorisation sur place (tableau actuel uniquement)</div>
              <div class="row-inline">
                <button type="button" class="op-btn accent" (click)="cleanCurrentBoardOnly()">
                  🧼 Nettoyer les titres & Classer par Flux Métier
                </button>
                <button type="button" class="op-btn" (click)="clearBoard(true)">✓ Masquer/Retirer terminées</button>
              </div>
            </div>
          </ng-container>

          <!-- TAB 1: SELECTIVE MERGE & CONTINUITY -->
          <ng-container *ngIf="activeTab === 'merge'">
            <div class="card-box">
              <div class="card-label">1. Nettoyer le tableau actif (annulable via ↩️)</div>
              <div class="row-inline">
                <button type="button" class="op-btn" (click)="clearBoard(true)">✓ Retirer terminées</button>
                <button type="button" class="op-btn danger" (click)="clearBoard(false)">🗑️ Tout vider</button>
              </div>
            </div>

            <div class="card-box">
              <div class="card-label">2. Choisir la source à fusionner ou rouvrir</div>
              <div class="row-inline">
                <select class="field-input" [(ngModel)]="selectedSourceKey" (ngModelChange)="loadSourcePreview()">
                  <optgroup label="📌 Tableaux Vivants">
                    <option *ngFor="let b of otherPersistentBoards" [value]="b.id">{{ b.icon }} {{ b.title }}</option>
                  </optgroup>
                  <optgroup label="🗄️ Archives Quotidiennes">
                    <option *ngFor="let d of otherDailyDates" [value]="d">📆 {{ formatKey(d) }}</option>
                  </optgroup>
                </select>
                <button type="button" class="op-btn" (click)="openSelectedBoard()" [disabled]="!selectedSourceKey">
                  👁️ Ouvrir
                </button>
                <button type="button" class="op-btn" (click)="triggerJsonUpload()">
                  📂 .JSON
                </button>
              </div>

              <div class="row-inline">
                <label class="toggle-label">
                  <input type="checkbox" [(ngModel)]="onlyOpen" (ngModelChange)="rebuildFilteredPreview()" />
                  Tâches ouvertes uniquement
                </label>
                <label class="toggle-label">
                  <input type="checkbox" [(ngModel)]="autoAlign" />
                  Réaligner après fusion
                </label>
                <label class="toggle-label">
                  <input type="checkbox" [(ngModel)]="includeZones" />
                  Importer régions
                </label>
              </div>
            </div>

            <div class="card-box" *ngIf="previewNotes.length > 0">
              <div class="row-inline" style="justify-content: space-between;">
                <span class="card-label">
                  3. Sélectionner les tâches ({{ selectedIds.size }}/{{ previewNotes.length }})
                </span>
                <div class="row-inline">
                  <button type="button" class="op-btn" (click)="selectAllPreview(true)">Tout</button>
                  <button type="button" class="op-btn" (click)="selectAllPreview(false)">Aucun</button>
                </div>
              </div>

              <div class="preview-list">
                <label
                  *ngFor="let note of previewNotes"
                  class="preview-row"
                  [class.is-match]="!!matchMap.get(note.id)">
                  <input
                    type="checkbox"
                    [checked]="selectedIds.has(note.id)"
                    (change)="toggleId(note.id)" />
                  <span class="preview-title">{{ note.title }}</span>
                  <span
                    *ngIf="matchMap.get(note.id) as m"
                    class="sim-badge"
                    [class.exact]="m.score >= 0.95"
                    [title]="m.reasons.join(' • ')">
                    {{ m.score >= 0.95 ? 'Doublon' : Math.round(m.score * 100) + '% proche' }}
                  </span>
                </label>
              </div>

              <button
                type="button"
                class="op-btn primary"
                [disabled]="selectedIds.size === 0"
                (click)="applySelectiveMerge()">
                ➕ Fusionner {{ selectedIds.size }} tâche(s) vers le mur actif
              </button>
            </div>
            <div class="empty-hint" *ngIf="previewNotes.length === 0">
              Aucune tâche à afficher pour cette source.
            </div>
          </ng-container>

          <!-- TAB 2: CROSS-BOARD DUPLICATES & ROLLOVERS -->
          <ng-container *ngIf="activeTab === 'similar'">
            <div class="card-box" *ngIf="recurringClusters().length > 0">
              <div class="card-label">Tâches similaires ou reportées entre tableaux</div>
              <div class="preview-list" style="max-height: 340px;">
                <div *ngFor="let c of recurringClusters()" class="preview-row" style="flex-direction: column; align-items: stretch; gap: 6px;">
                  <div class="row-inline" style="justify-content: space-between;">
                    <strong style="font-size: 13px; color: #f8fafc;">{{ c.canonicalTitle }}</strong>
                    <span class="sim-badge">{{ c.notes.length }}x • {{ c.boardKeys.length }} tableau(x)</span>
                  </div>
                  <div style="font-size: 11px; color: #94a3b8;">
                    Tableaux : {{ c.boardKeys.map(formatKey).join(', ') }}
                  </div>
                  <div class="row-inline" style="justify-content: flex-end;">
                    <button type="button" class="op-btn accent" (click)="aggregateCluster(c.notes)">
                      🔗 Agréger sur ce mur
                    </button>
                  </div>
                </div>
              </div>
            </div>
            <div class="empty-hint" *ngIf="recurringClusters().length === 0">
              Aucun doublon ou report récurrent détecté pour le moment.
            </div>
          </ng-container>

          <!-- TAB 3: LAPTOP <-> MOBILE SYNC -->
          <ng-container *ngIf="activeTab === 'sync'">
            <div class="card-box">
              <div class="row-inline" style="justify-content: space-between;">
                <span class="card-label">Relais Sync Local (Wi-Fi / Tailscale)</span>
                <span class="status-pill" [class]="sync.syncStatus()">
                  {{ sync.syncStatus() === 'synced' ? '✓ Synchronisé' : sync.syncStatus() === 'syncing' ? '⏳ Sync...' : sync.syncStatus() === 'offline' ? '● Hors-ligne' : '○ Prêt' }}
                </span>
              </div>
              <div class="row-inline">
                <input
                  type="text"
                  class="field-input"
                  [(ngModel)]="syncUrlDraft"
                  placeholder="http://192.168.192.122:8787" />
                <button type="button" class="op-btn primary" (click)="runSync()">
                  🔄 Synchroniser
                </button>
              </div>
              <div style="font-size: 11px; color: #94a3b8;">
                Lancez <code>npm run sync-server</code> sur le laptop/PC2. Fusion LWW automatique avec protection contre la résurrection des suppressions.
              </div>
              <div *ngIf="syncFeedback" style="font-size: 12px; color: #ffb066;">{{ syncFeedback }}</div>
            </div>

            <div class="card-box">
              <div class="card-label">Handoff Sans Serveur (Web Share / Fichier Vault)</div>
              <div class="row-inline">
                <button type="button" class="op-btn accent" (click)="exportVault()">
                  📤 Partager / Exporter Vault Complet
                </button>
                <button type="button" class="op-btn" (click)="importVault()">
                  📥 Importer & Fusionner Vault
                </button>
              </div>
            </div>
          </ng-container>
        </div>
      </div>
    </div>
  `
})
export class BoardFusionModalComponent implements OnInit {
  @Output() close = new EventEmitter<void>();
  @Output() toast = new EventEmitter<string>();

  store = inject(TaskstickStoreService);
  private similarity = inject(BoardSimilarityService);
  sync = inject(BoardSyncService);

  Math = Math;
  streams = BUSINESS_STREAMS;
  activeTab: 'unify' | 'merge' | 'similar' | 'sync' = 'unify';

  readonly unifyPreview = signal<UnificationPreviewReport | null>(null);

  selectedSourceKey = '';
  onlyOpen = true;
  autoAlign = true;
  includeZones = false;

  private rawSourceNotes: ADHDPostItNote[] = [];
  private loadedSnapshot: IdeationWallSnapshot | null = null;
  previewNotes: ADHDPostItNote[] = [];
  selectedIds = new Set<string>();
  matchMap = new Map<string, BoardSimilarityMatch>();

  readonly recurringClusters = signal<ReturnType<BoardSimilarityService['findRecurringRollovers']>>([]);
  syncUrlDraft = '';
  syncFeedback = '';

  get otherPersistentBoards() {
    const active = this.store.selectedDateKey();
    return this.store.persistentBoards().filter(b => b.id !== active);
  }

  get otherDailyDates() {
    const active = this.store.selectedDateKey();
    return this.store.availableDates().filter(d => d !== active);
  }

  async ngOnInit() {
    this.syncUrlDraft = this.sync.syncEndpoint();
    await this.store.refreshAvailableDates();
    this.unifyPreview.set(await this.store.previewMasterUnification());
    this.selectedSourceKey = this.otherDailyDates[0] || this.otherPersistentBoards[0]?.id || '';
    if (this.selectedSourceKey) {
      await this.loadSourcePreview();
    }
    await this.refreshRecurringClusters();
  }

  async openUnifyTab() {
    this.activeTab = 'unify';
    this.unifyPreview.set(await this.store.previewMasterUnification());
  }

  async runFullMasterUnification() {
    const report = await this.store.unifyAllHistoricalBoardsIntoMaster();
    this.toast.emit(
      `🌐 Tableau Maître unifié : ${report.canonicalNoteCount} tâches uniques (−${report.duplicatesMerged} doublons, +${report.inferredFiliations} filiations) !`
    );
    this.close.emit();
  }

  async cleanCurrentBoardOnly() {
    const count = await this.store.cleanAndCategorizeActiveBoard();
    this.toast.emit(`🧼 ${count} Post-it nettoyés et rangés par Flux Métier !`);
    this.close.emit();
  }

  formatKey = (key: string): string => {
    const b = this.store.persistentBoards().find(x => x.id === key);
    if (b) return `${b.icon} ${b.title}`;
    if (key && key.length === 8 && /^\d{8}$/.test(key)) {
      return `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6)}`;
    }
    return key;
  };

  async loadSourcePreview() {
    this.loadedSnapshot = null;
    if (!this.selectedSourceKey) {
      this.rawSourceNotes = [];
      this.rebuildFilteredPreview();
      return;
    }
    const { notes } = await this.store.fetchNotesForBoard(this.selectedSourceKey);
    this.rawSourceNotes = notes;
    this.rebuildFilteredPreview();
  }

  rebuildFilteredPreview() {
    this.previewNotes = this.onlyOpen
      ? this.rawSourceNotes.filter(n => this.store.isNoteOpen(n) || this.store.isThemaNote(n) || this.store.isPivotNote(n))
      : [...this.rawSourceNotes];

    const matches = this.similarity.compareBoards(this.store.notes(), this.previewNotes, 0.42);
    this.matchMap = new Map(matches.map(m => [m.incomingNote.id, m]));

    this.selectedIds = new Set(
      this.previewNotes
        .filter(n => {
          const m = this.matchMap.get(n.id);
          return !m || m.score < 0.95;
        })
        .map(n => n.id)
    );
  }

  toggleId(id: string) {
    if (this.selectedIds.has(id)) this.selectedIds.delete(id);
    else this.selectedIds.add(id);
  }

  selectAllPreview(checked: boolean) {
    this.selectedIds = checked ? new Set(this.previewNotes.map(n => n.id)) : new Set();
  }

  async openSelectedBoard() {
    if (!this.selectedSourceKey) return;
    await this.store.switchDate(this.selectedSourceKey);
    this.toast.emit(`📅 Tableau ouvert : ${this.formatKey(this.selectedSourceKey)}`);
    this.close.emit();
  }

  async clearBoard(onlyCompleted: boolean) {
    const removed = await this.store.clearActiveBoard(onlyCompleted);
    this.toast.emit(`🧹 ${removed} Post-it retiré(s). (↩️ pour annuler)`);
    this.close.emit();
  }

  triggerJsonUpload() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async (e: Event) => {
      const target = e.target as HTMLInputElement;
      const file = target.files?.[0];
      if (!file) return;
      try {
        const snapshot = JSON.parse(await file.text()) as IdeationWallSnapshot;
        if (!Array.isArray(snapshot.notes)) throw new Error('Invalid JSON');
        this.loadedSnapshot = snapshot;
        this.rawSourceNotes = snapshot.notes;
        this.rebuildFilteredPreview();
        this.toast.emit(`📂 Aperçu chargé : ${snapshot.notes.length} notes`);
      } catch {
        this.toast.emit('⚠️ Fichier JSON invalide.');
      }
    };
    input.click();
  }

  async applySelectiveMerge() {
    const source = this.loadedSnapshot || this.selectedSourceKey;
    if (!source) return;
    const count = await this.store.mergeSelectiveNotes(source, Array.from(this.selectedIds), {
      autoLayout: this.autoAlign,
      includeZones: this.includeZones
    });
    this.toast.emit(`🔀 Fusion réussie : +${count} note(s) intégrée(s) !`);
    this.close.emit();
  }

  async openSimilarTab() {
    this.activeTab = 'similar';
    await this.refreshRecurringClusters();
  }

  async refreshRecurringClusters() {
    const { notes } = await this.store.fetchAllWorkspaceGraph();
    this.recurringClusters.set(this.similarity.findRecurringRollovers(notes, 0.72));
  }

  async aggregateCluster(clusterNotes: ADHDPostItNote[]) {
    if (clusterNotes.length < 2) return;
    const sorted = [...clusterNotes].sort((a, b) => a.createdAt - b.createdAt);
    const base = sorted[sorted.length - 1];
    let patch: Partial<ADHDPostItNote> = {};
    for (let i = 0; i < sorted.length - 1; i++) {
      patch = { ...patch, ...this.similarity.mergeSimilarPair({ ...base, ...patch }, sorted[i]) };
    }
    const existingOnActive = this.store.notes().find(n =>
      sorted.some(c => c.id === n.id)
    );
    if (existingOnActive) {
      await this.store.updateNote(existingOnActive.id, patch);
      this.toast.emit(`🔗 Historique agrégé sur "${existingOnActive.title}"`);
    } else {
      await this.store.addNote({ ...base, ...patch, id: undefined });
      this.toast.emit(`🔗 Tâche récurrente agrégée & ajoutée sur ce mur !`);
    }
    await this.refreshRecurringClusters();
  }

  async runSync() {
    this.sync.setSyncEndpoint(this.syncUrlDraft);
    const res = await this.sync.syncNow();
    this.syncFeedback = res.message;
    this.toast.emit(res.ok ? `🔄 ${res.message}` : `⚠️ ${res.message}`);
  }

  async exportVault() {
    const msg = await this.sync.shareOrExportFullVault();
    this.syncFeedback = msg;
    this.toast.emit(`📤 ${msg}`);
  }

  importVault() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async (e: Event) => {
      const target = e.target as HTMLInputElement;
      const file = target.files?.[0];
      if (!file) return;
      try {
        const res = await this.sync.importFullVaultFromFile(file);
        this.syncFeedback = `Vault importé : ${res.notes} notes, ${res.boards} tableaux.`;
        this.toast.emit(`📥 ${this.syncFeedback}`);
      } catch {
        this.syncFeedback = 'Fichier Vault invalide.';
        this.toast.emit('⚠️ Fichier Vault invalide.');
      }
    };
    input.click();
  }
}
