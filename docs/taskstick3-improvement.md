# Taskstick3 - Improvement

[Taskstick](directory;file:///c%3A/Dev/Taskstick) 
We have a problem that on a browser everyday the tasklist is getting renewed. This can be good when we want to start from scratch a new tasklist. But it is not at all a good practice if some tasks of the previous session were still pending and require to be contuined and not forgotten. We can export and import old lists but it lack a fusion mecanism How to manage the previous board with the new one?
- How can we recall the previous task board?
- How can we merge different tasks lists?
- How can we aggregate and find similarities from one task board to another?
- How can we multi-select tasks and grab them all together?


---

## Resolution in Taskstick v3.0

See the full technical design in [taskstick3-architecture-blueprint.md](./taskstick3-architecture-blueprint.md):

1. **Recall Previous Task Board**:
   - **Named Persistent Boards** (`🏠 Maison & Famille`, `🚗 Route & Perso`, plus custom boards) live alongside daily `YYYYMMDD` boards in the grouped board selector.
   - **Morning Continuity Banner**: Automatically detects unfinished tasks from the previous active day when opening an empty daily board, offering 1-tap carry-over (`lineageOriginId` + `rolloverCount` preserved).
2. **Merge Different Task Lists**:
   - **Board Fusion Studio** (`BoardFusionModalComponent`) provides cherry-pick selective merging from any persistent board, historical date, or `.json` file with open-only filtering and optional auto-layout.
   - **Local Sync Relay** (`tools/sync-server.mjs`) + **Web Share Vault** keep laptop and mobile synchronized offline-first via LWW merge & deletion tombstones.
3. **Aggregate & Find Similarities Across Boards**:
   - **`BoardSimilarityService`** scores pairs using lineage ID match, accent-folded token Jaccard, character trigram Dice, and tag/nature overlap.
   - Surfaces duplicates & chronic rollovers with 1-tap **Agréger & Relier** (merging notes, tags, micro-checklists, and incrementing `rolloverCount`).
4. **Multi-Select & Grab Together**:
   - Unified Pointer Events lasso marquee (`Shift+Drag` on desktop or `☑️ Sélection / Lasso` mode on mobile/desktop), rigid 1:1 batch drag, and a **Floating Batch Action Dock** (recolor, complete, wrap in Region, aggregate similar, move/copy to another board, delete).

---

## Living Master Board & Driving Business-Stream Copilot (v3.1 Upgrade)

5. **Single Living Master Board (`🌐 Tableau Maître`) & Chronological Historical Unifier**:
   - **`StreamUnifierService`** (`src/app/services/stream-unifier.service.ts`) replays all existing `YYYYMMDD` daily journals oldest-to-newest into `board-master`, stripping legacy `task: (yellow)` / `[ ] (pink)` prefixes, preserving monotonic completions (`✓`) with a full `evolutionLog`, inferring stream filiations (`depends_on` / `parent_of`), and grouping cards into 6 Business Stream regions (`⚖️ Admin`, `💼 Jobs`, `💻 Tech`, `🏠 Maison`, `🚗 Route`, `📥 Général`).
   - **Progressive Complexity Bar** on the Wall provides 1-tap Stream Lens pills and an **Active Horizon** toggle (`✓ Masquer terminées`) while preserving historical trails in **🧬 Lineage KG**.
6. **Hands-Free Driving Business-Stream Problem Solver**:
   - **🚗 Mode Route** adds thumb-friendly Stream Filter pills, a Driving Queue Navigator (`⏭️ Passer`), auto-categorized voice task capture with automatic lineage linking (`addSmartTaskWithLineage`), and a 1-tap/voice **`🛠️ Débloquer Flux`** solver that diagnoses blockers and reads a 3-step action plan aloud via TTS.
