// src/app/services/storage-migration.adapter.ts
import { Injectable } from '@angular/core';
import { TaskstickDbService } from './taskstick-db.service';
import { ADHDPostItNote, PostItColor, PostItNature, PostItStatus } from '../models/taskstick-graph.model';

const VALID_COLORS = new Set<string>(['yellow', 'pink', 'blue', 'green', 'purple', 'orange']);

@Injectable({ providedIn: 'root' })
export class StorageMigrationAdapter {
  constructor(private db: TaskstickDbService) {}

  /**
   * Scans localStorage for existing 'journal-YYYYMMDD' keys,
   * parses tasks into ADHDPostItNote records in IndexedDB without
   * modifying or deleting the original localStorage keys.
   */
  async migrateLegacyLocalStorage(): Promise<{ migratedDates: string[]; totalNotes: number }> {
    const migratedDates: string[] = [];
    let totalNotes = 0;

    const allKeys = Object.keys(localStorage).filter(k => k.startsWith('journal-'));

    for (const key of allKeys) {
      const dateKey = key.replace('journal-', '');
      const rawText = localStorage.getItem(key) ?? '';

      await this.db.journals.put({
        dateKey,
        rawMmd: rawText,
        syncedAt: Date.now()
      });

      const existingForDate = await this.db.notes.where('zoneId').equals(dateKey).count();
      if (existingForDate === 0 && rawText.trim()) {
        const parsedNotes = this.parseMmdToNotes(rawText, dateKey);
        if (parsedNotes.length > 0) {
          await this.db.notes.bulkPut(parsedNotes);
          totalNotes += parsedNotes.length;
        }
      }

      migratedDates.push(dateKey);
    }

    return { migratedDates, totalNotes };
  }

  /**
   * Serializes current notes back into Mermaid-compatible text and commits
   * to localStorage.setItem(`journal-${dateKey}`, mmd), guaranteeing
   * 100% backward compatibility for Monaco and legacy visualizers.
   */
  async syncGraphToLegacyLocalStorage(dateKey: string, notes: ADHDPostItNote[]): Promise<string> {
    const mmd = this.serializeNotesToMmd(notes);
    localStorage.setItem(`journal-${dateKey}`, mmd);

    await this.db.journals.put({
      dateKey,
      rawMmd: mmd,
      syncedAt: Date.now()
    });

    return mmd;
  }

  /**
   * Cleans stacked legacy prefixes/suffixes (task:, [ ], [✓], (yellow), trailing thème/sous-tâche)
   * and recovers structured status, color, nature, and tags.
   */
  extractStructuredTokens(
    rawLine: string,
    fallbackColor: PostItColor = 'yellow',
    fallbackStatus: PostItStatus = 'open'
  ): {
    cleanTitle: string;
    status: PostItStatus;
    color: PostItColor;
    tags: string[];
    nature?: PostItNature;
  } {
    let working = (rawLine || '').trim();
    let status: PostItStatus = fallbackStatus;
    let color: PostItColor = fallbackColor;
    const tagSet = new Set<string>();

    // Iteratively strip any combination of leading bullets, task:/event:/email:, [ ]/[x]/[✓], and (color)
    let changed = true;
    while (changed && working.length > 0) {
      changed = false;

      const prefixMatch = working.match(/^(?:[-*+]\s*|(?:task|event|email):\s*)/i);
      if (prefixMatch) {
        working = working.slice(prefixMatch[0].length).trim();
        changed = true;
      }

      const statusMatch = working.match(/^\[\s*([xX✓vV ]?)\s*\]\s*/);
      if (statusMatch) {
        const marker = (statusMatch[1] || '').trim().toLowerCase();
        if (marker === 'x') status = 'done_cross';
        else if (marker === '✓' || marker === 'v') status = 'done_check';
        else if (fallbackStatus === 'open') status = 'open';
        working = working.slice(statusMatch[0].length).trim();
        changed = true;
      }

      const doneTokenMatch = working.match(/^done:(cross|check)\s*/i);
      if (doneTokenMatch) {
        status = doneTokenMatch[1].toLowerCase() === 'cross' ? 'done_cross' : 'done_check';
        working = working.slice(doneTokenMatch[0].length).trim();
        changed = true;
      }

      const colorMatch = working.match(/^\(\s*([a-zA-Z]+)\s*\)\s*/);
      if (colorMatch && VALID_COLORS.has(colorMatch[1].toLowerCase())) {
        color = colorMatch[1].toLowerCase() as PostItColor;
        working = working.slice(colorMatch[0].length).trim();
        changed = true;
      }
    }

    // Extract explicit #hashtags anywhere in the title
    const hashMatches = working.match(/#[\p{L}\p{N}_-]+/gu) ?? [];
    for (const h of hashMatches) {
      tagSet.add(h.slice(1).toLowerCase());
    }
    working = working.replace(/#[\p{L}\p{N}_-]+/gu, ' ').replace(/\s+/g, ' ').trim();

    // Strip trailing un-prefixed serialization tags (e.g. "... sous-tâche thème")
    let trailingChanged = true;
    while (trailingChanged && working.length > 0) {
      trailingChanged = false;
      const trail = working.match(/\s+(sous-tâche|sous-tache|subtask|thème|theme|pivot|milestone|jalon)$/i);
      if (trail) {
        const tok = trail[1].toLowerCase();
        if (tok === 'sous-tache' || tok === 'subtask') tagSet.add('sous-tâche');
        else if (tok === 'theme') tagSet.add('thème');
        else if (tok === 'milestone' || tok === 'jalon') tagSet.add('pivot');
        else tagSet.add(tok);
        working = working.slice(0, working.length - trail[0].length).trim();
        trailingChanged = true;
      }
    }

    let nature: PostItNature | undefined;
    if (tagSet.has('sous-tâche')) {
      nature = 'action';
      tagSet.delete('thème'); // A subtask of a theme is a concrete action, not a theme itself
    } else if (tagSet.has('pivot')) {
      nature = 'pivot';
    } else if (tagSet.has('thème')) {
      nature = 'theme';
    }

    return {
      cleanTitle: working || rawLine.trim(),
      status,
      color,
      tags: Array.from(tagSet),
      nature
    };
  }

  /**
   * Parses plaintext Mermaid diagram / task lists into ADHDPostItNote structures.
   */
  parseMmdToNotes(text: string, dateKey: string): ADHDPostItNote[] {
    const lines = text.split('\n');
    const notes: ADHDPostItNote[] = [];
    const colors: PostItColor[] = ['yellow', 'pink', 'blue', 'green', 'purple', 'orange'];
    let colorIdx = 0;
    let startX = 60;
    let startY = 80;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith('%%') || line.startsWith('graph ') || line.startsWith('mindmap') || line.startsWith('kanban')) {
        continue;
      }

      const fallbackColor = colors[colorIdx % colors.length];
      const extracted = this.extractStructuredTokens(line, fallbackColor, 'open');
      if (!extracted.cleanTitle) continue;

      const note: ADHDPostItNote = {
        id: `note-${dateKey}-${i + 1}`,
        title: extracted.cleanTitle,
        content: '',
        color: extracted.color,
        status: extracted.status,
        nature: extracted.nature,
        tags: extracted.tags,
        position: { x: startX, y: startY },
        zIndex: 10 + i,
        zoneId: dateKey,
        firstSeenDate: /^\d{8}$/.test(dateKey) ? dateKey : undefined,
        lastTouchedDate: /^\d{8}$/.test(dateKey) ? dateKey : undefined,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        cognitiveLoad: 'medium',
        estimatedMinutes: extracted.nature === 'theme' || extracted.nature === 'pivot' ? 0 : 20,
        isBlocked: false
      };

      notes.push(note);
      colorIdx++;
      startX += 240;
      if (startX > 960) {
        startX = 60;
        startY += 220;
      }
    }

    return notes;
  }

  /**
   * Generates clean Mermaid markdown from a list of notes (tags always #-prefixed).
   */
  private serializeNotesToMmd(notes: ADHDPostItNote[]): string {
    const lines: string[] = ['%% Generated by Taskstick Ideation Wall %%'];

    for (const note of notes) {
      const statusMarker = note.status === 'done_cross' ? '[x]' : (note.status === 'done_check' ? '[✓]' : '[ ]');
      const formattedTags = (note.tags || [])
        .map(t => t.trim())
        .filter(Boolean)
        .map(t => (t.startsWith('#') ? t : `#${t}`));
      const tagStr = formattedTags.length ? ' ' + formattedTags.join(' ') : '';
      lines.push(`task: ${statusMarker} (${note.color}) ${note.title}${tagStr}`);
    }

    return lines.join('\n');
  }
}
