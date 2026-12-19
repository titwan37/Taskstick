// src/app/coach-assistant/coach-road-assistant.component.ts
import { Component, Input, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TaskstickStoreService } from '../services/taskstick-store.service';
import { VoiceDiarizationService } from '../services/voice-diarization.service';
import { PersonalCoachService } from '../services/personal-coach.service';
import { KbFact } from '../models/taskstick-graph.model';

@Component({
  selector: 'app-coach-road-assistant',
  standalone: true,
  imports: [CommonModule, FormsModule],
  styleUrl: './coach-road-assistant.css',
  template: `
    <div class="coach-root" [class.dark]="dark">
      <div class="sub-tabs">
        <button type="button" class="sub-tab" [class.active]="mode === 'road'" (click)="mode = 'road'">
          🚗 Mode Route
        </button>
        <button type="button" class="sub-tab" [class.active]="mode === 'diarize'" (click)="mode = 'diarize'">
          🎙️ Diarisation ({{ voice.segments().length }})
        </button>
        <button type="button" class="sub-tab" [class.active]="mode === 'coach'" (click)="openCoachTab()">
          🧠 Coach & KB
        </button>
      </div>

      <div class="coach-body">
        <!-- TARGET BOARD SELECTOR (SHARED) -->
        <div class="pill-row">
          <span style="font-size:11px; color:#94a3b8; font-weight:700;">Cible :</span>
          <button
            *ngFor="let b of store.persistentBoards()"
            type="button"
            class="pill-btn"
            [class.active]="targetBoardKey === b.id"
            (click)="targetBoardKey = b.id">
            {{ b.icon }} {{ b.title }}
          </button>
          <button
            type="button"
            class="pill-btn"
            [class.active]="targetBoardKey === store.selectedDateKey()"
            (click)="targetBoardKey = store.selectedDateKey()">
            📅 Actif
          </button>
        </div>

        <!-- TAB 1: HANDS-FREE ROAD HUD -->
        <ng-container *ngIf="mode === 'road'">
          <button
            type="button"
            class="hud-mic-btn"
            [class.recording]="voice.isRecording()"
            (click)="toggleRoadVoice()">
            <span>{{ voice.isRecording() ? '🔴 ÉCOUTE ACTIVE — TAP POUR STOP' : '🎙️ PARLER AU COACH ROUTE' }}</span>
            <span style="font-size:11px; font-weight:700; opacity:.85;">
              {{ voice.activeNodeUsed() }} · Locuteur : {{ voice.activeSpeakerLabel() }}
            </span>
          </button>

          <div class="level-bar">
            <div class="level-fill" [style.width.%]="voice.audioLevel() * 100"></div>
          </div>

          <div class="spotlight-box">
            <span style="font-size:11px; font-weight:800; color:#ffb066;">⚡ PROCHAINE TÂCHE PRIORITAIRE</span>
            <div class="spotlight-title">
              {{ store.topStartingPoint()?.title || 'Aucune action prioritaire en attente 🎉' }}
            </div>
            <div class="pill-row">
              <button type="button" class="pill-btn active" (click)="readBriefAloud()">
                🔊 Écouter Brief
              </button>
              <button
                type="button"
                class="pill-btn ok"
                *ngIf="store.topStartingPoint() as top"
                (click)="completeTopTask(top.id)">
                ✓ Terminé → Suivante
              </button>
              <button type="button" class="pill-btn warn" *ngIf="voice.isSpeaking()" (click)="voice.stopSpeaking()">
                ⏹️ Stop Audio
              </button>
            </div>
          </div>

          <div class="panel-card">
            <div class="input-row">
              <input
                type="text"
                class="txt-input"
                [(ngModel)]="quickCommand"
                (keydown.enter)="sendQuickRoadCommand()"
                placeholder='Ex: "Ajoute acheter du lait" ou "Brief"...' />
              <button type="button" class="pill-btn active" (click)="sendQuickRoadCommand()">Envoyer</button>
            </div>

            <div *ngIf="lastAssistantReply()" style="padding:10px; border-radius:8px; background:#0f172a; border-left:3px solid #ff7700; font-size:14px;">
              <strong>Coach :</strong> {{ lastAssistantReply() }}
            </div>
          </div>
        </ng-container>

        <!-- TAB 2: DIARIZATION & HANDOFF NOTES -->
        <ng-container *ngIf="mode === 'diarize'">
          <div class="panel-card">
            <div class="pill-row" style="justify-content:space-between;">
              <div class="pill-row">
                <button
                  type="button"
                  class="pill-btn"
                  [class.warn]="voice.isRecording()"
                  (click)="toggleDiarizeRecording()">
                  {{ voice.isRecording() ? '⏹️ Stop Session' : '🎙️ Démarrer Diarisation' }}
                </button>
                <button type="button" class="pill-btn" (click)="voice.clearSegments()" *ngIf="voice.segments().length > 0">
                  Vider
                </button>
              </div>
              <span style="font-size:11px; color:#94a3b8;">
                {{ voice.lastPitchHz() ? 'F0: ' + voice.lastPitchHz() + 'Hz' : voice.activeNodeUsed() }}
              </span>
            </div>

            <div class="pill-row">
              <span style="font-size:11px; color:#94a3b8;">Locuteur actif :</span>
              <button
                *ngFor="let sp of voice.speakerRoster()"
                type="button"
                class="pill-btn"
                [class.active]="voice.activeSpeakerLabel() === sp"
                (click)="voice.activeSpeakerLabel.set(sp)">
                👤 {{ sp }}
              </button>
              <button type="button" class="pill-btn" (click)="promptNewSpeaker()">+ Locuteur</button>
            </div>

            <div class="input-row">
              <input
                type="text"
                class="txt-input"
                [(ngModel)]="manualTurnText"
                (keydown.enter)="addManualTurn()"
                placeholder="Ajouter un tour de parole manuel..." />
              <button type="button" class="pill-btn active" (click)="addManualTurn()">+ Tour</button>
            </div>

            <div class="seg-list">
              <div *ngFor="let seg of voice.segments()" class="seg-item" [class.emphasis]="seg.emphasis">
                <div class="seg-meta">
                  {{ seg.speaker }} {{ seg.pitchHz ? '· ' + seg.pitchHz + 'Hz' : '' }} {{ seg.emphasis ? '· ⚡ CRITIQUE' : '' }}
                </div>
                <div>{{ seg.transcript }}</div>
              </div>
              <div *ngIf="voice.segments().length === 0" style="font-size:12px; color:#94a3b8; text-align:center; padding:14px;">
                Démarrez l'enregistrement ou saisissez des tours de parole pour consolider vos notes.
              </div>
            </div>

            <div class="pill-row">
              <select class="txt-input" style="max-width:210px;" [(ngModel)]="exportProfile">
                <option value="human_handover">🤝 Handover Humain</option>
                <option value="ai_agent">🤖 Spec Agent IA</option>
              </select>
              <button
                type="button"
                class="pill-btn active"
                [disabled]="voice.segments().length === 0"
                (click)="consolidateSession()">
                ⚡ Consolider & Créer Post-it
              </button>
            </div>
            <div *ngIf="consolidationNotice" style="font-size:12px; color:#6ee7b7;">{{ consolidationNotice }}</div>
          </div>

          <div class="panel-card" *ngIf="consolidatedMarkdown">
            <div class="pill-row" style="justify-content:space-between;">
              <strong>Aperçu Handoff Markdown</strong>
              <div class="pill-row">
                <button type="button" class="pill-btn" (click)="copyMarkdown()">📋 Copier</button>
                <button type="button" class="pill-btn ok" (click)="downloadMarkdown()">📥 .MD</button>
              </div>
            </div>
            <div class="md-preview">{{ consolidatedMarkdown }}</div>
          </div>
        </ng-container>

        <!-- TAB 3: COACH, ANALYSIS, USER KB & SETTINGS -->
        <ng-container *ngIf="mode === 'coach'">
          <div class="panel-card" *ngIf="coach.lastAnalysis() as an">
            <div style="font-weight:800; color:#ffb066;">📊 Analyse Holistique Multi-Tableaux</div>
            <div style="font-size:13px;">{{ an.summary }}</div>
            <div style="font-size:12px; color:#a7f3d0;">{{ an.focusRecommendation }}</div>
            <div *ngFor="let om of an.omissions" class="kb-row">
              <span><strong>{{ om.title }}</strong> — {{ om.detail }}</span>
              <button type="button" class="pill-btn active" (click)="createNoteFromOmission(om.title)">+ Mur</button>
            </div>
          </div>

          <div class="panel-card">
            <strong>💬 Discussion avec le Coach</strong>
            <div class="chat-feed">
              <div *ngFor="let m of coach.messages()" class="chat-msg" [class]="m.role">
                <div>{{ m.content }}</div>
                <div style="font-size:9px; opacity:.7; margin-top:3px;">{{ m.timestamp }} · {{ m.model }}</div>
              </div>
            </div>
            <div class="input-row">
              <input
                type="text"
                class="txt-input"
                [(ngModel)]="chatDraft"
                (keydown.enter)="sendCoachChat()"
                placeholder="Demandez une synthèse, une priorité, ou un ajout..." />
              <button type="button" class="pill-btn active" [disabled]="coach.isThinking()" (click)="sendCoachChat()">
                {{ coach.isThinking() ? '…' : 'Envoyer' }}
              </button>
            </div>
          </div>

          <div class="panel-card">
            <div class="pill-row" style="justify-content:space-between;">
              <strong>🧠 Mémoire Utilisateur (user_kb.json)</strong>
              <div class="pill-row">
                <button type="button" class="pill-btn" (click)="exportKb()">📤 Exporter</button>
                <button type="button" class="pill-btn" (click)="importKb()">📥 Importer</button>
              </div>
            </div>
            <div class="input-row">
              <select class="txt-input" style="max-width:120px;" [(ngModel)]="newFactCategory">
                <option value="home">Maison</option>
                <option value="admin">Admin</option>
                <option value="project">Projet</option>
                <option value="contact">Contact</option>
                <option value="style">Style</option>
              </select>
              <input
                type="text"
                class="txt-input"
                [(ngModel)]="newFactText"
                (keydown.enter)="addKbFact()"
                placeholder="Fait durable à retenir..." />
              <button type="button" class="pill-btn ok" (click)="addKbFact()">+</button>
            </div>
            <div *ngFor="let f of coach.userKb().facts" class="kb-row">
              <span><strong>[{{ f.category }}]</strong> {{ f.content }}</span>
              <button type="button" class="pill-btn" (click)="coach.deleteKbFact(f.id)">✕</button>
            </div>
          </div>

          <div class="panel-card">
            <strong>⚙️ Nœuds IA & Audio (PC2-Nitro / Fallback)</strong>
            <div class="input-row">
              <input class="txt-input" [(ngModel)]="coachEndpointDraft" placeholder="Ollama /api/chat URL" />
              <input class="txt-input" style="max-width:190px;" [(ngModel)]="coachModelDraft" placeholder="lfm3-omni:latest" />
            </div>
            <div class="input-row">
              <input class="txt-input" [(ngModel)]="sttEndpointDraft" placeholder="STT /v1/audio/transcriptions URL" />
              <input class="txt-input" [(ngModel)]="ttsEndpointDraft" placeholder="TTS /v1/audio/speech URL" />
            </div>
            <div class="pill-row" style="justify-content:space-between;">
              <label style="font-size:12px; display:flex; align-items:center; gap:6px;">
                <input type="checkbox" [ngModel]="voice.config().autoSpeakReplies" (ngModelChange)="voice.updateConfig({ autoSpeakReplies: $event })" />
                🔊 Réponse vocale auto (TTS)
              </label>
              <button type="button" class="pill-btn active" (click)="saveEndpoints()">Enregistrer</button>
            </div>
          </div>
        </ng-container>
      </div>
    </div>
  `
})
export class CoachRoadAssistantComponent implements OnInit {
  @Input() dark = true;

  store = inject(TaskstickStoreService);
  voice = inject(VoiceDiarizationService);
  coach = inject(PersonalCoachService);

  mode: 'road' | 'diarize' | 'coach' = 'road';
  targetBoardKey = 'board-road';

  quickCommand = '';
  manualTurnText = '';
  chatDraft = '';
  exportProfile: 'human_handover' | 'ai_agent' = 'human_handover';
  consolidatedMarkdown = '';
  consolidationNotice = '';

  newFactCategory: KbFact['category'] = 'home';
  newFactText = '';

  coachEndpointDraft = '';
  coachModelDraft = '';
  sttEndpointDraft = '';
  ttsEndpointDraft = '';

  ngOnInit() {
    this.targetBoardKey = this.store.selectedDateKey() || 'board-road';
    this.coachEndpointDraft = this.coach.config().endpoint;
    this.coachModelDraft = this.coach.config().model;
    this.sttEndpointDraft = this.voice.config().sttEndpoint;
    this.ttsEndpointDraft = this.voice.config().ttsEndpoint;
  }

  lastAssistantReply(): string {
    const list = this.coach.messages();
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].role === 'assistant') return list[i].content;
    }
    return '';
  }

  async toggleRoadVoice() {
    if (this.voice.isRecording()) {
      this.voice.stopSession();
    } else {
      await this.voice.startSession(async (seg) => {
        if (this.mode === 'road') {
          await this.coach.sendMessage(seg.transcript, this.targetBoardKey);
        }
      });
    }
  }

  async toggleDiarizeRecording() {
    if (this.voice.isRecording()) {
      this.voice.stopSession();
    } else {
      await this.voice.startSession();
    }
  }

  async readBriefAloud() {
    await this.coach.sendMessage('Brief priorités', this.targetBoardKey);
  }

  async completeTopTask(id: string) {
    await this.store.toggleNoteStatus(id);
    const next = this.store.topStartingPoint();
    const msg = next
      ? `Tâche validée ! Suivante : ${next.title}.`
      : 'Tâche validée ! Plus aucune action prioritaire.';
    if (this.voice.config().autoSpeakReplies) {
      this.voice.speakMarkdown(msg).catch(() => {});
    }
  }

  async sendQuickRoadCommand() {
    if (!this.quickCommand.trim()) return;
    const text = this.quickCommand;
    this.quickCommand = '';
    await this.coach.sendMessage(text, this.targetBoardKey);
  }

  promptNewSpeaker() {
    if (typeof window === 'undefined') return;
    const label = window.prompt('Nom du locuteur :');
    if (label) this.voice.addSpeaker(label);
  }

  addManualTurn() {
    if (!this.manualTurnText.trim()) return;
    this.voice.commitManualTranscript(this.manualTurnText);
    this.manualTurnText = '';
  }

  async consolidateSession() {
    const segs = this.voice.segments();
    if (segs.length === 0) return;
    const res = await this.coach.consolidateAndApplyToBoard(
      segs,
      this.targetBoardKey,
      this.exportProfile,
      `Notes Diarisées (${new Date().toISOString().slice(0, 10)})`
    );
    this.consolidatedMarkdown = res.session.consolidatedMarkdown || '';
    this.consolidationNotice = `✓ ${res.createdCount} Post-it créé(s) sur ${this.targetBoardKey}.`;
  }

  copyMarkdown() {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(this.consolidatedMarkdown).catch(() => {});
    }
  }

  downloadMarkdown() {
    const blob = new Blob([this.consolidatedMarkdown], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `taskstick-handoff-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async openCoachTab() {
    this.mode = 'coach';
    await this.coach.analyzeWorkspace();
  }

  async sendCoachChat() {
    if (!this.chatDraft.trim()) return;
    const text = this.chatDraft;
    this.chatDraft = '';
    await this.coach.sendMessage(text, this.targetBoardKey);
  }

  async createNoteFromOmission(title: string) {
    await this.store.addNote({ title, zoneId: this.targetBoardKey, color: 'orange', tags: ['coach'] });
  }

  async addKbFact() {
    if (!this.newFactText.trim()) return;
    await this.coach.addKbFact(this.newFactCategory, this.newFactText, 'Coach Taskstick');
    this.newFactText = '';
  }

  exportKb() {
    const blob = new Blob([this.coach.exportUserKbJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'user_kb.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  importKb() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async (e: Event) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        await this.coach.importUserKbJson(await file.text());
      } catch { /* ignore invalid JSON */ }
    };
    input.click();
  }

  saveEndpoints() {
    this.coach.updateConfig({ endpoint: this.coachEndpointDraft, model: this.coachModelDraft });
    this.voice.updateConfig({ sttEndpoint: this.sttEndpointDraft, ttsEndpoint: this.ttsEndpointDraft });
  }
}
