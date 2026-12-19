// src/app/lineage-kg/lineage-kg-view.component.ts
import { Component, Input, OnInit, OnDestroy, ElementRef, ViewChild, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TaskstickStoreService } from '../services/taskstick-store.service';
import {
  LineageKgBuilderService,
  LineageCard,
  LineageEdge,
  LineageGraphPayload,
  LineageAdjacency
} from '../services/lineage-kg-builder.service';

@Component({
  selector: 'app-lineage-kg-view',
  standalone: true,
  imports: [CommonModule, FormsModule],
  styleUrl: './lineage-kg-view.component.css',
  template: `
    <div class="tl-root" [class.dark]="dark">
      <div class="tl-toolbar">
        <input
          type="text"
          class="tl-search"
          [(ngModel)]="searchQuery"
          (ngModelChange)="rebuildFilteredView()"
          placeholder="🔍 Filtrer tâches, tags, dates..." />

        <select class="tl-select" [(ngModel)]="selectedSchool" (ngModelChange)="rebuildFilteredView()">
          <option value="all">Tous les thèmes</option>
          <option *ngFor="let s of schoolList()" [value]="s.id">{{ s.name }}</option>
        </select>

        <button type="button" class="tl-btn" [class.active]="traversalMode === 'chain'" (click)="setTraversalMode('chain')">
          Chaîne
        </button>
        <button type="button" class="tl-btn" [class.active]="traversalMode === 'onehop'" (click)="setTraversalMode('onehop')">
          1-Hop
        </button>
        <button type="button" class="tl-btn" [class.active]="tracePathMode" (click)="toggleTracePath()">
          ⇢ Tracer
        </button>
        <button type="button" class="tl-btn" [class.active]="egoFocusActive" [disabled]="!selectedCard() && !egoFocusActive" (click)="toggleEgoFocus()">
          ◎ Ego
        </button>
        <button type="button" class="tl-btn" [class.active]="edgeMode === 'curved'" (click)="edgeMode = 'curved'; computeRenderedEdges()">
          Courbe
        </button>
        <button type="button" class="tl-btn" [class.active]="edgeMode === 'orthogonal'" (click)="edgeMode = 'orthogonal'; computeRenderedEdges()">
          Ortho
        </button>
        <button type="button" class="tl-btn" [class.active]="edgeMode === 'straight'" (click)="edgeMode = 'straight'; computeRenderedEdges()">
          Droite
        </button>
        <button type="button" class="tl-btn" [class.active]="listMode" (click)="listMode = !listMode">
          ☰ Liste
        </button>
        <button type="button" class="tl-btn" (click)="refresh()">↻</button>

        <span class="tl-stat">{{ payload().meta.nodeCount }} nœuds · {{ payload().meta.edgeCount }} liens</span>
      </div>

      <!-- MOBILE / LIST MODE -->
      <div class="tl-mobile-list" *ngIf="listMode">
        <ng-container *ngFor="let era of payload().eras">
          <div class="tl-mobile-year-hdr">{{ era.label }} — {{ era.sub }}</div>
          <div
            *ngFor="let card of cardsForEra(era.id)"
            class="tl-mobile-row"
            (click)="selectCard(card)">
            <div>
              <div class="tl-mobile-row-title">{{ card.name }}</div>
              <div class="tl-mobile-row-sub">
                {{ payload().schools[card.school]?.name || card.school }} · {{ card.roles.join(' · ') }}
              </div>
            </div>
            <span class="tl-role-chip">{{ card.kind === 'entity' ? 'Jalon' : 'Action' }}</span>
          </div>
        </ng-container>
        <div *ngIf="allCards().length === 0" style="padding:24px; text-align:center; color:#94a3b8;">
          Aucune tâche enregistrée dans le graphe pour le moment.
        </div>
      </div>

      <!-- HYBRID 3-LAYER CANVAS STAGE -->
      <div class="tl-stage" *ngIf="!listMode">
        <div class="tl-era-margin">
          <div
            class="tl-era-stack"
            [style.transform]="'translateY(' + roundedPanY() + 'px) scaleY(' + scale + ')'">
            <div
              *ngFor="let era of payload().eras"
              class="tl-era-marker"
              [style.top.px]="era.top"
              [style.height.px]="era.h"
              (click)="jumpToEra(era.top)">
              <div class="tl-era-lbl">{{ era.label }}</div>
              <div class="tl-era-sub">{{ era.sub }}</div>
            </div>
          </div>
        </div>

        <div
          #viewportEl
          class="tl-viewport"
          (pointerdown)="onPointerDown($event)"
          (pointermove)="onPointerMove($event)"
          (pointerup)="onPointerUp($event)"
          (pointercancel)="onPointerUp($event)"
          (wheel)="onWheel($event)">
          <div
            class="tl-canvas-inner"
            [style.width.px]="payload().canvasW"
            [style.height.px]="payload().canvasH"
            [style.transform]="'translate(' + roundedPanX() + 'px,' + roundedPanY() + 'px) scale(' + scale + ')'">

            <!-- Layer 1: Background Era Bands SVG -->
            <svg class="tl-svg-layer" [attr.width]="payload().canvasW" [attr.height]="payload().canvasH">
              <ng-container *ngFor="let era of payload().eras; let i = index">
                <rect
                  x="0"
                  [attr.y]="era.top"
                  [attr.width]="payload().canvasW"
                  [attr.height]="era.h"
                  [attr.fill]="era.tint"
                  [attr.fill-opacity]="i % 2 === 0 ? 0.06 : 0.032" />
                <line
                  x1="0"
                  [attr.y1]="era.top + era.h"
                  [attr.x2]="payload().canvasW"
                  [attr.y2]="era.top + era.h"
                  stroke="rgba(212,160,23,0.38)"
                  stroke-width="1" />
              </ng-container>
            </svg>

            <!-- Layer 2: Edge Routing SVG -->
            <svg class="tl-svg-layer" [attr.width]="payload().canvasW" [attr.height]="payload().canvasH">
              <defs>
                <marker id="tl-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="#94a3b8" />
                </marker>
              </defs>
              <!-- Base edges -->
              <g>
                <path
                  *ngFor="let re of renderedEdges()"
                  [attr.d]="re.d"
                  fill="none"
                  [attr.stroke]="re.color"
                  [attr.stroke-width]="re.highlighted ? re.w + 1.1 : re.w"
                  [attr.stroke-dasharray]="re.dash || null"
                  [attr.stroke-opacity]="hasHighlight() ? (re.highlighted ? 0.98 : 0.06) : 0.55"
                  marker-end="url(#tl-arr)" />
              </g>
              <!-- Inline pills for highlighted edges (<= 18) -->
              <g *ngIf="highlightedEdgeCount() > 0 && highlightedEdgeCount() <= 18">
                <ng-container *ngFor="let re of renderedEdges()">
                  <text
                    *ngIf="re.highlighted && re.note"
                    [attr.x]="re.labelX"
                    [attr.y]="re.labelY"
                    text-anchor="middle"
                    fill="#f8fafc"
                    font-size="10"
                    font-weight="700">
                    {{ re.note }}
                  </text>
                </ng-container>
              </g>
            </svg>

            <!-- Layer 3: DOM Cards -->
            <div class="tl-cards-layer">
              <div
                *ngFor="let card of allCards()"
                class="tl-card"
                tabindex="0"
                [class.is-entity]="card.kind === 'entity'"
                [class.is-selected]="selectedCard()?.id === card.id"
                [class.is-dim]="hasHighlight() && !highlightNodes().has(card.id)"
                [style.left.px]="card.x"
                [style.top.px]="card.y"
                [style.width.px]="card.w"
                [style.height.px]="card.h"
                [style.--node-color]="payload().schools[card.school]?.color || '#f59e0b'"
                (click)="onCardClick($event, card)">
                <div class="tl-card-title">{{ card.name }}</div>
                <div class="tl-card-meta">
                  <span>{{ card.date }}</span>
                  <span *ngFor="let r of card.roles" class="tl-role-chip">{{ r }}</span>
                </div>
              </div>
            </div>
          </div>

          <!-- Minimap (Desktop) -->
          <svg
            class="tl-minimap"
            viewBox="0 0 168 210"
            (click)="onMinimapClick($event)">
            <rect
              *ngFor="let era of payload().eras; let i = index"
              x="0"
              [attr.y]="era.top * minimapScaleY()"
              width="168"
              [attr.height]="era.h * minimapScaleY()"
              [attr.fill]="era.tint"
              fill-opacity="0.14" />
            <circle
              *ngFor="let card of allCards()"
              [attr.cx]="card.x * minimapScaleX()"
              [attr.cy]="card.y * minimapScaleY()"
              r="2.5"
              [attr.fill]="payload().schools[card.school]?.color || '#ff7700'" />
            <rect
              [attr.x]="minimapVp().x"
              [attr.y]="minimapVp().y"
              [attr.width]="minimapVp().w"
              [attr.height]="minimapVp().h"
              fill="none"
              stroke="#ff7700"
              stroke-width="1.5" />
          </svg>
        </div>

        <!-- Inspector Sidebar / Mobile Bottom Sheet -->
        <aside class="tl-inspector" [class.is-peek]="sheetPeek" *ngIf="selectedCard() as sc">
          <div class="tl-sheet-grip" (click)="sheetPeek = !sheetPeek"></div>
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
            <div>
              <div class="tl-insp-title">{{ sc.name }}</div>
              <div class="tl-insp-meta">
                {{ sc.date }} · {{ payload().schools[sc.school]?.name }} · {{ sc.roles.join(' · ') }}
              </div>
            </div>
            <button type="button" class="tl-btn" (click)="clearSelection()">✕</button>
          </div>

          <div class="tl-insp-box" *ngIf="sc.noteRef.content">
            <strong>Notes</strong>
            <div style="white-space:pre-wrap; font-size:11px; color:#cbd5e1;">{{ sc.noteRef.content }}</div>
          </div>

          <div class="tl-insp-box" *ngIf="sc.rolloverCount > 0">
            <strong>↻ Continuité</strong>
            <span style="font-size:11px; color:#facc15;">Reportée {{ sc.rolloverCount }} fois entre tableaux</span>
          </div>

          <div class="tl-insp-box" *ngIf="incidentLinks().length > 0">
            <strong>Liens ({{ incidentLinks().length }})</strong>
            <div
              *ngFor="let item of incidentLinks()"
              class="tl-insp-link"
              (click)="selectCard(item.card)">
              {{ item.dir }} <strong>{{ item.edge.note }}</strong> — {{ item.card.name }}
            </div>
          </div>

          <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:auto;">
            <button type="button" class="tl-btn active" (click)="openOnBoard(sc)">
              ↗ Ouvrir Tableau
            </button>
            <button type="button" class="tl-btn" (click)="launchFocus(sc)">
              🎯 Focus
            </button>
            <button type="button" class="tl-btn" (click)="toggleDone(sc)">
              ✓ Terminé
            </button>
          </div>
        </aside>
      </div>
    </div>
  `
})
export class LineageKgViewComponent implements OnInit, OnDestroy {
  @Input() dark = true;
  @ViewChild('viewportEl') viewportEl?: ElementRef<HTMLDivElement>;

  store = inject(TaskstickStoreService);
  private builder = inject(LineageKgBuilderService);

  private fullPayload: LineageGraphPayload | null = null;
  readonly payload = signal<LineageGraphPayload>({
    meta: { nodeCount: 0, edgeCount: 0, eraCount: 0, topicCount: 0 },
    eras: [],
    schools: {},
    linkTypes: {},
    people: [],
    entities: [],
    edges: [],
    canvasW: 980,
    canvasH: 520
  });

  readonly allCards = computed(() => [...this.payload().people, ...this.payload().entities]);
  readonly schoolList = computed(() => Object.values(this.payload().schools));
  readonly renderedEdges = signal<Array<{
    id: string; d: string; color: string; w: number; dash: string;
    labelX: number; labelY: number; note: string; highlighted: boolean;
  }>>([]);

  readonly selectedCard = signal<LineageCard | null>(null);
  readonly highlightNodes = signal<Set<string>>(new Set());
  readonly highlightEdges = signal<Set<string>>(new Set());
  readonly hasHighlight = computed(() => this.highlightNodes().size > 0);
  readonly highlightedEdgeCount = computed(() => this.highlightEdges().size);

  readonly incidentLinks = computed(() => {
    const sc = this.selectedCard();
    if (!sc) return [];
    const cmap = new Map(this.allCards().map(c => [c.id, c]));
    return this.payload().edges
      .filter(e => e.from === sc.id || e.to === sc.id)
      .map(e => {
        const otherId = e.from === sc.id ? e.to : e.from;
        const card = cmap.get(otherId);
        return card ? { edge: e, card, dir: e.from === sc.id ? '→' : '←' } : null;
      })
      .filter((x): x is { edge: LineageEdge; card: LineageCard; dir: string } => !!x);
  });

  searchQuery = '';
  selectedSchool = 'all';
  traversalMode: 'chain' | 'onehop' = 'chain';
  edgeMode: 'curved' | 'orthogonal' | 'straight' = 'curved';
  tracePathMode = false;
  traceOriginId: string | null = null;
  egoFocusActive = false;
  listMode = false;
  sheetPeek = false;

  pan = { x: 0, y: 0 };
  scale = 1;
  private adj: LineageAdjacency = this.builder.buildAdjacency([]);
  private pointerMap = new Map<number, { x: number; y: number }>();
  private dragStart: { x: number; y: number; panX: number; panY: number; moved: boolean } | null = null;
  private pinchStart: { dist: number; scale: number; midX: number; midY: number; panX: number; panY: number } | null = null;

  roundedPanX = () => Math.round(this.pan.x);
  roundedPanY = () => Math.round(this.pan.y);
  minimapScaleX = () => 168 / Math.max(1, this.payload().canvasW);
  minimapScaleY = () => 210 / Math.max(1, this.payload().canvasH);
  minimapVp = () => {
    const vp = this.viewportEl?.nativeElement.getBoundingClientRect();
    const vw = vp ? vp.width : 800;
    const vh = vp ? vp.height : 500;
    const sx = this.minimapScaleX();
    const sy = this.minimapScaleY();
    return {
      x: Math.max(0, Math.min(168, (-this.pan.x / this.scale) * sx)),
      y: Math.max(0, Math.min(210, (-this.pan.y / this.scale) * sy)),
      w: Math.max(12, Math.min(168, (vw / this.scale) * sx)),
      h: Math.max(12, Math.min(210, (vh / this.scale) * sy))
    };
  };

  async ngOnInit() {
    if (typeof window !== 'undefined' && window.innerWidth <= 640) {
      this.listMode = true;
    }
    await this.refresh();
  }

  ngOnDestroy() {
    this.pointerMap.clear();
  }

  async refresh() {
    const ws = await this.store.fetchAllWorkspaceGraph();
    this.fullPayload = this.builder.buildGraph(ws.notes, ws.edges, ws.boards, ws.zones);
    this.rebuildFilteredView();
  }

  rebuildFilteredView() {
    if (!this.fullPayload) return;
    const q = this.searchQuery.trim().toLowerCase();

    const matches = (c: LineageCard) => {
      if (this.selectedSchool !== 'all' && c.school !== this.selectedSchool) return false;
      if (q && !c.name.toLowerCase().includes(q) && !c.date.toLowerCase().includes(q)) return false;
      return true;
    };

    const people = this.fullPayload.people.filter(matches).map(c => ({ ...c }));
    const entities = this.fullPayload.entities.filter(matches).map(c => ({ ...c }));
    const keptIds = new Set([...people, ...entities].map(c => c.id));
    const edges = this.fullPayload.edges.filter(e => keptIds.has(e.from) && keptIds.has(e.to));

    const laidOut = this.builder.layoutGraph({
      ...this.fullPayload,
      people,
      entities,
      edges,
      meta: { ...this.fullPayload.meta, edgeCount: edges.length }
    });

    this.adj = this.builder.buildAdjacency(laidOut.edges);
    this.payload.set(laidOut);
    this.computeRenderedEdges();
  }

  computeRenderedEdges() {
    const p = this.payload();
    const cmap = new Map([...p.people, ...p.entities].map(c => [c.id, c]));
    const hiEdges = this.highlightEdges();

    // Group parallel edges between same pair for bow separation
    const pairCount = new Map<string, number>();
    const pairIndex = new Map<string, number>();
    for (const e of p.edges) {
      const k = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
      pairCount.set(k, (pairCount.get(k) || 0) + 1);
    }

    const out = [];
    for (const e of p.edges) {
      const src = cmap.get(e.from);
      const tgt = cmap.get(e.to);
      if (!src || !tgt) continue;
      const k = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
      const idx = pairIndex.get(k) || 0;
      pairIndex.set(k, idx + 1);
      const total = pairCount.get(k) || 1;
      const parallelOffset = idx - (total - 1) / 2;

      const routed = this.builder.routeEdgePath(src, tgt, this.edgeMode, parallelOffset);
      const lt = p.linkTypes[e.type] || { color: '#94a3b8', w: 1.5, dash: '' };
      out.push({
        id: e.id,
        d: routed.d,
        color: lt.color,
        w: lt.w,
        dash: lt.dash,
        labelX: routed.labelX,
        labelY: routed.labelY,
        note: e.note,
        highlighted: hiEdges.has(e.id)
      });
    }
    this.renderedEdges.set(out);
  }

  cardsForEra(eraId: string): LineageCard[] {
    return this.allCards().filter(c => c.era === eraId);
  }

  setTraversalMode(mode: 'chain' | 'onehop') {
    this.traversalMode = mode;
    this.tracePathMode = false;
    const sc = this.selectedCard();
    if (sc) this.applyHighlight(sc.id);
  }

  toggleTracePath() {
    this.tracePathMode = !this.tracePathMode;
    this.traceOriginId = this.tracePathMode ? (this.selectedCard()?.id || null) : null;
  }

  toggleEgoFocus() {
    const sc = this.selectedCard();
    if (!this.egoFocusActive && !sc) return;
    this.egoFocusActive = !this.egoFocusActive;
    if (this.egoFocusActive && sc) {
      const cols = typeof window !== 'undefined' && window.innerWidth <= 640 ? 2 : 3;
      const ego = this.builder.computeHyperFocusLayout(this.payload(), this.adj, sc.id, cols);
      this.adj = this.builder.buildAdjacency(ego.edges);
      this.payload.set(ego);
      this.pan = { x: 20, y: 10 };
      this.scale = 1;
      this.computeRenderedEdges();
    } else {
      this.rebuildFilteredView();
    }
  }

  onCardClick(event: MouseEvent, card: LineageCard) {
    event.stopPropagation();
    if (this.dragStart?.moved) return;

    if (this.tracePathMode && this.traceOriginId && this.traceOriginId !== card.id) {
      const path = this.builder.shortestLineagePath(this.adj, this.traceOriginId, card.id);
      if (path) {
        this.highlightNodes.set(path.nodes);
        this.highlightEdges.set(path.edges);
        this.computeRenderedEdges();
      }
      this.tracePathMode = false;
      this.traceOriginId = null;
      this.selectedCard.set(card);
      return;
    }

    this.selectCard(card);
  }

  selectCard(card: LineageCard) {
    this.selectedCard.set(card);
    this.sheetPeek = false;
    if (this.tracePathMode) this.traceOriginId = card.id;
    this.applyHighlight(card.id);
  }

  private applyHighlight(cardId: string) {
    const res = this.traversalMode === 'chain'
      ? this.builder.fullTemporalLineage(this.adj, cardId)
      : this.builder.directNeighborhood(this.adj, cardId);
    this.highlightNodes.set(res.nodes);
    this.highlightEdges.set(res.edges);
    this.computeRenderedEdges();
  }

  clearSelection() {
    this.selectedCard.set(null);
    this.highlightNodes.set(new Set());
    this.highlightEdges.set(new Set());
    this.computeRenderedEdges();
  }

  jumpToEra(top: number) {
    this.pan.y = -top * this.scale + 18;
  }

  onMinimapClick(event: MouseEvent) {
    const svg = event.currentTarget as SVGSVGElement;
    const rect = svg.getBoundingClientRect();
    const wx = (event.clientX - rect.left) / this.minimapScaleX();
    const wy = (event.clientY - rect.top) / this.minimapScaleY();
    const vp = this.viewportEl?.nativeElement.getBoundingClientRect();
    if (!vp) return;
    this.pan.x = vp.width / 2 - wx * this.scale;
    this.pan.y = vp.height / 2 - wy * this.scale;
  }

  onPointerDown(event: PointerEvent) {
    if ((event.target as HTMLElement).closest('.tl-card')) return;
    this.pointerMap.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.pointerMap.size === 1) {
      this.dragStart = { x: event.clientX, y: event.clientY, panX: this.pan.x, panY: this.pan.y, moved: false };
      this.pinchStart = null;
    } else if (this.pointerMap.size === 2) {
      const pts = Array.from(this.pointerMap.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      this.pinchStart = {
        dist,
        scale: this.scale,
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
        panX: this.pan.x,
        panY: this.pan.y
      };
    }
  }

  onPointerMove(event: PointerEvent) {
    if (!this.pointerMap.has(event.pointerId)) return;
    this.pointerMap.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (this.pointerMap.size === 2 && this.pinchStart) {
      const pts = Array.from(this.pointerMap.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const nextScale = Math.max(0.3, Math.min(2.4, this.pinchStart.scale * (dist / this.pinchStart.dist)));
      this.scale = nextScale;
      return;
    }

    if (this.dragStart) {
      const dx = event.clientX - this.dragStart.x;
      const dy = event.clientY - this.dragStart.y;
      if (Math.hypot(dx, dy) > 6) this.dragStart.moved = true;
      this.pan.x = this.dragStart.panX + dx;
      this.pan.y = this.dragStart.panY + dy;
    }
  }

  onPointerUp(event: PointerEvent) {
    this.pointerMap.delete(event.pointerId);
    if (this.pointerMap.size < 2) this.pinchStart = null;
    if (this.pointerMap.size === 0) {
      setTimeout(() => { this.dragStart = null; }, 0);
    }
  }

  onWheel(event: WheelEvent) {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.08 : 0.92;
    this.scale = Math.max(0.3, Math.min(2.4, this.scale * factor));
  }

  async openOnBoard(card: LineageCard) {
    await this.store.switchDate(card.boardKey);
    this.store.activeWorkspaceZone.set('wall');
  }

  launchFocus(card: LineageCard) {
    this.store.setActiveFocusNote(card.noteRef, true);
  }

  async toggleDone(card: LineageCard) {
    await this.store.switchDate(card.boardKey);
    await this.store.toggleNoteStatus(card.id);
    await this.refresh();
  }
}
