# Taskstick v3.0 — Road, Lineage & Voice Coach Architecture Blueprint

> **Version**: 3.0.0  
> **Target Use Cases**: Laptop deep-work + 3h/day mobile road commute, personal & home management (`🏠 Maison & Famille`, `🚗 Route & Perso`), multi-board continuity, Knowledge Graph lineage visualization, and hands-free voice diarization / AI coaching.  
> **Reference Foundations**:
> - `Taskstick v2` (`src/app/services/taskstick-store.service.ts`, `workflow-layout.service.ts`)
> - `RepoScroller` Topical Lineage (`docs/KB/topical-lineage-architecture-and-visual-techniques.md`)
> - `Markdown-publisher` Coach & Voice (`docs/AddAICoach.md`, `docs/AddSTT.md`, `src/app/coach.rs`, `src/app/voice.rs`)
> - `AiVoicePublisher` / `VoiceDocForge` (`docs/AiVoiceWizard - ArchitectureConcept.md`)

---

## 1. Executive Problem Statement & Design Goals

While Taskstick v2 delivered a spatial Post-it DAG wall with Sugiyama layout, weekly cascading planner, and focus spotlight, daily mobile use on a 3-hour commute exposes four gaps:

1. **Daily Board Reset vs. Task Continuity** ([taskstick3-improvement.md](./taskstick3-improvement.md)):
   - Opening the app on a new day starts from an empty `YYYYMMDD` board, risking silent loss of pending personal or home tasks.
   - Users need **Named Persistent Boards** (`🏠 Maison & Famille`, `🚗 Route & Perso`), a **Morning Carry-Over Continuity Banner**, **Cross-Board Similarity & Fusion**, and **Lasso Multi-Select / Batch Move**.
2. **Phone ↔ Laptop Synchronization Without Cloud Lock-In**:
   - An installable **Offline-First PWA** (`manifest.webmanifest` + `sw.js`) runs seamlessly in road dead-zones.
   - A zero-dependency Node **Local Sync Relay** (`tools/sync-server.mjs`) performs Last-Write-Wins (LWW) delta sync with deletion tombstones over LAN/Tailscale, supplemented by 1-tap **Web Share / JSON Vault** handoff.
3. **Cross-Board History & Knowledge Graph Lineage**:
   - Adopting RepoScroller's **Topical Lineage** 3-layer hybrid architecture (`DOM Cards + SVG Edges + Synchronized EraMargin`) answers: *"How did this recurring task evolve across days, which topic owns it, and what milestones does it unblock?"*
4. **Hands-Free Voice Diarization & Conversational Road Assistant**:
   - Combining `Markdown-publisher`'s holistic FNV-1a multi-tab Coach + `user_kb.json` memory with `AiVoicePublisher`'s VAD / biomarker emphasis detection / AST handover consolidation yields a **Mode Route HUD** + **Diarized Note Handoff** + **Personal Assistant** that works remote-first (`PC2-Nitro` `192.168.192.122`) and falls back gracefully offline (Web Speech STT/TTS + local WebAudio VAD/F0 turn segmentation).

---

## 2. System Topology

```mermaid
flowchart TB
    subgraph Client ["Taskstick v3 PWA (Angular 21 + Dexie IndexedDB v2)"]
        UI_Shell["Responsive Shell: Top Nav (Desktop) / Bottom Bar (Mobile)"]
        Wall["Ideation Wall + Lasso Multi-Select + Fusion Studio"]
        Planner["Weekly Cascading Planner"]
        Lineage["Topical Lineage KG View (DOM + SVG + EraMargin)"]
        Coach["Coach & Road HUD (Diarization + Handover + user_kb)"]
        Store["TaskstickStoreService + BoardSimilarityService"]
        Sync["BoardSyncService (LWW + Tombstones + Web Share)"]
        Voice["VoiceDiarizationService (WebAudio 16kHz VAD / F0)"]
        CoachSvc["PersonalCoachService (FNV-1a Workspace Context)"]
    end

    subgraph SyncRelay ["LAN / Tailscale Sync Relay"]
        NodeSrv["tools/sync-server.mjs (:8787) -> vault.json"]
    end

    subgraph RemoteGPU ["PC2-Nitro GPU Node (Remote-First)"]
        Whisper["faster-whisper STT (:8001/v1/audio/transcriptions)"]
        Ollama["Ollama LLM (:11434/api/chat) lfm3-omni / qwen3.5"]
        TTS["TTS Audio (:8880/v1/audio/speech)"]
    end

    subgraph OfflineFallback ["Offline Road Fallback (Browser Native)"]
        WebSpeech["Web Speech API STT + speechSynthesis TTS"]
        DetParser["Deterministic Action/Handover Extractor"]
    end

    UI_Shell --> Wall & Planner & Lineage & Coach
    Wall & Planner & Lineage & Coach --> Store
    Store <--> Sync
    Sync <-->|GET /pull, POST /push| NodeSrv
    Coach --> Voice & CoachSvc
    Voice -->|800ms Timeout| Whisper & TTS
    Voice -.->|Offline Fallback| WebSpeech
    CoachSvc -->|Remote-First| Ollama
    CoachSvc -.->|Offline Fallback| DetParser
```

---

## 3. Data Continuity, Named Persistent Boards, Similarity & Sync

### 3.1 Dexie Schema v2 (`src/app/services/taskstick-db.service.ts`)

Version 1 stores remain untouched for seamless IndexedDB migration. Version 2 adds:

| Table | Primary & Secondary Indexes | Purpose |
| :--- | :--- | :--- |
| `notes` | `id, color, status, clusterId, zoneId, lineageOriginId, updatedAt` | Adds `lineageOriginId` & `rolloverCount` tracking across days |
| `edges` | `id, sourceId, targetId, type` | DAG & synergy links |
| `clusters` | `id` | Magnetic post-it clusters |
| `zones` | `id, label, boardId` | Board-scoped dashed regions (`!boardId \|\| boardId === activeKey`) |
| `journals` | `dateKey, syncedAt` | Legacy `.mmd` backward compatibility |
| `boards` | `id, kind, updatedAt` | Named persistent boards (`board-home`, `board-road`, custom) |
| `userKb` | `id, category, updatedAt` | Persistent `user_kb.json`-compatible facts |
| `voiceSessions` | `id, boardId, createdAt` | Diarized audio sessions & consolidated Markdown |
| `tombstones` | `id, deletedAt` | Tracks deleted note/edge/zone IDs so LWW sync never resurrects deletes |

### 3.2 Board Continuity & Carry-Over
- On `initStore()` / `switchDate(boardKey)`, if the active daily board (`YYYYMMDD`) is empty and a previous daily board contains open concrete tasks (`isNoteOpen && !isThemaNote`), `pendingCarryOver` surfaces a non-destructive banner:
  - **⚡ Rapatrier** copies open tasks (plus their parent Thèmes/Pivots for context) preserving `lineageOriginId = src.lineageOriginId || src.id` and incrementing `rolloverCount`.
  - **🔀 Choisir / Fusionner** opens the `BoardFusionModalComponent`.
  - **✕ Page blanche** dismisses the banner without altering historical data.

### 3.3 Lexical & Structural Similarity Engine (`BoardSimilarityService`)
Normalized tokens (lowercased, `NFD` accent-folded, FR/EN/DE stopwords stripped) and character trigrams produce a composite similarity score in `[0, 1]`:

$$\text{score}(a, b) = \begin{cases} 1.0 & \text{if } \text{lineageMatch} \lor \text{exactNormalizedTitle} \\ 0.55 \cdot J_{\text{tokens}}(a,b) + 0.30 \cdot D_{\text{trigrams}}(a,b) + 0.15 \cdot O_{\text{tags,nature}}(a,b) & \text{otherwise} \end{cases}$$

Matches classify as `exact`, `lineage_rollover`, `high_similarity`, or `tag_cluster`. Aggregating a pair merges unique content lines, unions `tags` and `microChecklist`, retains the earliest `lineageOriginId`, and increments `rolloverCount`.

### 3.4 Multi-Select, Lasso & Batch Operations
- **Pointer-Event Unification** on `IdeationWallComponent` works identically with mouse and touch (`touch-action: none` on `.canvas-viewport`).
- **Selection Triggers**: `Shift + Drag` on canvas (desktop), `☑️ Sélection / Lasso` mode button (mobile & desktop), or tapping notes in multi-select mode.
- **Rigid 1:1 Multi-Note Drag**: Captures initial positions of all selected notes at `pointerdown`, applying identical world-space $(\Delta X, \Delta Y)$ snapped to 10px increments.
- **Floating Batch Dock**: Batch color, status toggle, wrap in dashed `WhiteboardZone`, aggregate similar, move/copy to another board (`🏠 Maison`, `🚗 Route`, etc.), delete, and clear.

### 3.5 Local Sync Protocol (`tools/sync-server.mjs` + `BoardSyncService`)
- Zero-dependency Node ESM HTTP server bound to `0.0.0.0:8787` (accessible via LAN Wi-Fi or Tailscale).
- Endpoints: `GET /api/sync/health`, `GET /api/sync/pull`, `POST /api/sync/push`.
- Deterministic **Last-Write-Wins (LWW)** per record ID using `updatedAt` timestamps and tombstone filtering (`deletedIds`).
- Vault file persisted atomically to `tools/.sync-data/vault.json`.

---

## 4. Topical Lineage & Knowledge Graph View

Ported directly from RepoScroller's `topic_lineage` architecture into Angular (`LineageKgBuilderService` + `LineageKgViewComponent`):

### 4.1 Data Contract (`LineageGraphPayload`)
- **`eras[]`**: Persistent Boards band (`id: 'persistent'`) + chronological Daily date bands (`top`, `h`, `tint`, `count`).
- **`schools`**: Topics derived from parent `theme` notes, `WhiteboardZone` labels, or dominant color/tag.
- **`people[]`**: Solid bordered cards (`176×78px`) for concrete actions and theme roots.
- **`entities[]`**: Dashed bordered cards (`162×64px`) for `pivot` milestones and blocked gates.
- **`edges[]`**:
  - `fulfills` (`#34d399`): explicit `depends_on` edges.
  - `certification` (`#38bdf8`): edges connected to `pivot` milestones.
  - `deshi` (`#d4a017`): chronological rollover backbone linking tasks with shared `lineageOriginId` or similarity `>= 0.72` across dates.
  - `dojo` (`#fb7185`): `parent_of` / cluster hierarchy.
  - `collab` (`#94a3b8`): `synergy` edges & shared non-trivial `#tag` bridges (capped at 3 nearest neighbors per tag for O(N) clarity).

### 4.2 Visual Layers, Edge Routing & Mobile UX
1. **3-Layer Hybrid Stack**: `#tl-svg-bg` (era bands & guides) + `#tl-svg-edges` (base + highlight layers with inline labels) + `#tl-cards-layer` (keyboard-accessible HTML cards with `.is-dim` dimming).
2. **Synchronized `EraMargin` Rail**: Left rail transformed via `translateY(pan.y) scaleY(scale)` so labels stay locked to horizontal bands at zero layout cost; tap any band to jump smoothly.
3. **Edge Routing**: Same-row upward arch vs. vertical top/bottom exit with parallel bow offsets (`16px`), switchable between `curved` (cubic Bézier), `orthogonal` (Manhattan), and `straight`.
4. **Interactive Traversal Modes**: `Full Chain` (dual BFS), `1-Hop`, `⇢ Trace Path` (2-click shortest BFS), and `◎ Ego Focus` (focused node centered above year rows).
5. **Mobile First**: 1-finger pan + 2-finger midpoint pinch-zoom, auto-enabled `☰ Timeline List` on `<= 640px` screens with `52px` touch rows, and `58dvh`/`36dvh` bottom-sheet inspector below `900px`.

---

## 5. Voice Diarization, Note Handoff & Personal Road Assistant

### 5.1 Hybrid Remote-First Audio Pipeline (`VoiceDiarizationService`)
- **Primary Node**: `PC2-Nitro` (`192.168.192.122:8001` faster-whisper STT, `:8880` TTS) with `800ms` connect timeout; user-editable for Tailscale or OpenAI-compatible cloud APIs.
- **Offline Road Fallback**: Browser Web Speech API (`SpeechRecognition`) + `window.speechSynthesis`.
- **WebAudio 16kHz Mono Pipeline**:
  - Real-time RMS energy meter (`audioLevel` signal) & autocorrelation pitch estimator (`pitchHz` $F_0$).
  - Energy VAD slices utterances after `vadSilenceMs` (default 750ms) or 12s max chunk, encoding 16-bit PCM WAV in memory.
  - **Speaker-Turn Diarization**: 1-tap manual speaker pills (`Moi`, `Interlocuteur 2`, `Famille`) plus automatic speaker-turn shift hint when median $F_0$ jumps `> 35 Hz` after a `> 1.2s` pause.
  - **Emphasis Biomarker**: Flags `emphasis: true` when RMS peak exceeds `2.1×` running baseline or urgent keywords appear (*urgent*, *important*, *critique*, *ne pas oublier*), rendering `> [!IMPORTANT]` callouts in consolidated notes.

### 5.2 Holistic Coach & Consolidation (`PersonalCoachService`)
- **FNV-1a Cached Multi-Board `WORKSPACE_CONTEXT`**: Generates compact board summaries (title, top open actions, blocked bottlenecks, pivots) cached by content hash so context stays under ~600 tokens.
- **Compatible `user_kb.json`**: Persists user profile & facts (`admin | project | home | style | contact`) in Dexie `userKb` and imports/exports verbatim JSON compatible with `Markdown-publisher`.
- **AST-Style Handover Consolidation**:
  - Two destination profiles: **🤝 Handover Humain** (executive summary, speaker-attributed dialogue, decisions, `> [!IMPORTANT]` highlights, TODO checklist) and **🤖 Spec Agent IA** (structured YAML frontmatter, constraints, typed actions).
  - Emits executable `BoardPatchAction[]` (`add_note`, `complete_note`, `update_checkpoint`, `add_edge`, `add_kb_fact`) with full deterministic offline fallback when disconnected from `PC2-Nitro`, flagging offline sessions for optional 1-click LLM refinement once back home.
- **Interactive Road Dialog**: Accepts voice or text commands to add tasks to a chosen board (e.g., `🏠 Maison`), complete the active task, update a `ramCheckpoint`, or answer priority briefings aloud via sentence-pipelined TTS.
