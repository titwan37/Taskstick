// src/app/date-selector/date-selector.component.ts
import {
  Component,
  ChangeDetectionStrategy,
  Output,
  EventEmitter,
  OnInit,
  ChangeDetectorRef,
  inject,
  effect
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { TaskstickStoreService } from '../services/taskstick-store.service';
import { BoardMeta } from '../models/taskstick-graph.model';

@Component({
  selector: 'app-date-selector',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="board-selector-wrap">
      <select class="board-select" (change)="choose($event)" [value]="selected" title="Tableau Vivant ou Archive Quotidienne">
        <optgroup label="📌 Tableaux Vivants (Recommandé)">
          <option *ngFor="let b of persistentBoards" [value]="b.id">
            {{ b.icon }} {{ b.title }}
          </option>
        </optgroup>
        <optgroup label="🗄️ Archives Quotidiennes (Historique)">
          <option *ngFor="let d of dates" [value]="d">{{ format(d) }}</option>
        </optgroup>
      </select>
      <button type="button" class="add-board-btn" (click)="createBoard()" title="Créer un tableau thématique permanent">
        +
      </button>
    </div>
  `,
  styles: [`
    .board-selector-wrap {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .board-select {
      background: #1e293b;
      color: #fff;
      border: 1px solid #334155;
      padding: 0.3rem 0.5rem;
      border-radius: 6px;
      font-weight: 600;
      font-size: 12px;
      cursor: pointer;
      max-width: 190px;
    }
    .board-select option, .board-select optgroup {
      background: #0f172a;
      color: #fff;
    }
    .add-board-btn {
      background: #1e293b;
      color: #ff7700;
      border: 1px solid #334155;
      border-radius: 6px;
      width: 26px;
      height: 26px;
      font-size: 15px;
      font-weight: 800;
      line-height: 1;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .add-board-btn:hover {
      background: #ff7700;
      color: #000;
      border-color: #ff7700;
    }
    @media (max-width: 900px) {
      .board-select {
        font-size: 16px;
        max-width: 155px;
        padding: 0.2rem 0.35rem;
      }
      .add-board-btn {
        width: 30px;
        height: 30px;
      }
    }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DateSelectorComponent implements OnInit {
  @Output() dateChange = new EventEmitter<string>();
  dates: string[] = [];
  persistentBoards: BoardMeta[] = [];
  selected = '';

  private store = inject(TaskstickStoreService);
  private cdr = inject(ChangeDetectorRef);

  constructor() {
    effect(() => {
      const storeDates = this.store.availableDates();
      const boards = this.store.persistentBoards();
      const activeKey = this.store.selectedDateKey();

      this.persistentBoards = boards;
      if (storeDates && storeDates.length > 0) {
        this.dates = storeDates;
      }
      this.selected = activeKey || (this.dates[0] ?? '');
      this.cdr.markForCheck();
    });
  }

  async ngOnInit() {
    await this.refreshDates();
  }

  async refreshDates(): Promise<void> {
    this.persistentBoards = await this.store.loadPersistentBoards();
    const sortedDates = await this.store.refreshAvailableDates();
    this.dates = sortedDates;

    const activeKey = this.store.selectedDateKey();
    const isPersistent = this.persistentBoards.some(b => b.id === activeKey);
    this.selected = isPersistent || this.dates.includes(activeKey) ? activeKey : (this.dates[0] || '');

    this.cdr.markForCheck();
    this.dateChange.emit(this.selected);
  }

  choose(event: Event) {
    const val = (event.target as HTMLSelectElement).value;
    this.selected = val;
    this.dateChange.emit(val);
    this.store.switchDate(val);
  }

  async createBoard() {
    if (typeof window === 'undefined') return;
    const title = window.prompt('Nom du nouveau tableau permanent (ex: Garage, Finances, Vacances) :');
    if (!title || !title.trim()) return;
    const icon = window.prompt('Emoji / icône (optionnel) :', '📋') || '📋';
    const board = await this.store.createCustomBoard(title.trim(), icon.trim());
    this.selected = board.id;
    this.dateChange.emit(board.id);
    await this.store.switchDate(board.id);
    this.cdr.markForCheck();
  }

  /** Human readable yyyy-MM-dd */
  format(key: string): string {
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const todayHyphen = new Date().toISOString().slice(0, 10);
    const isToday = key === today || key === todayHyphen;

    if (key && key.length === 8 && /^\d{8}$/.test(key)) {
      const label = `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6)}`;
      return isToday ? `Aujourd'hui (${label})` : label;
    } else if (key && /^\d{4}-\d{2}-\d{2}$/.test(key)) {
      return isToday ? `Aujourd'hui (${key})` : key;
    }
    return key;
  }
}
