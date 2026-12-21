import type { Task } from '@ensydo/kernel';
import { noteUsage } from '../usage-note';
import { taskPieces, textsOf, type PieceKind } from './chunks';
import type { MeaningHit } from './index-store';
import { relatedRows } from './fuse';
import { meaningScoresFlag } from '../dev-flags.svelte';
import { MEANING_RULES } from './rules';

/** Why a related task is shown: the piece of it that matched (ult3oach) */
export interface RelatedWhy {
  kind: PieceKind;
  text: string;
  /** The file's, when it matched by one file's text */
  name?: string;
  score: number;
}

/**
 * Tasks related by meaning to what a search field holds (n232y15P), for
 * the search palette and the phone's search alike. It follows `query()` (null while the search is
 * closed or not searching tasks) until `stop()`, and asks the model a moment after typing stops
 * (rules.ts `pause`). They arrive after the words' results, so callers append them; while
 * `settled` is false, callers keep the list they showed, so it changes once (`hold`, ult3oach).
 * The phone's search loads this module apart: its search is part of the app's start
 * (start-budget.json).
 */
export class RelatedByMeaning {
  #found = $state.raw<{ text: string; hits: MeaningHit[] } | null>(null);
  /** The text the hold gave up waiting for */
  #late = $state<string | null>(null);
  /** Search by meaning, once loaded: no hold while it can't search (off, no model yet) */
  #meaning = $state.raw<{ readonly searchable: boolean } | null>(null);
  /** Stops following the field */
  readonly stop: () => void;
  /** Whether rows show their score (a developer flag, for tuning) */
  get scores(): boolean {
    return meaningScoresFlag.on();
  }

  constructor(query: () => string | null) {
    void import('./meaning.svelte').then(({ meaning }) => (this.#meaning = meaning));
    this.stop = $effect.root(() => {
      $effect(() => {
        const text = query()?.trim() ?? '';
        if (text.length < 3) {
          this.#found = null;
          return;
        }
        // A hold that ran out for this text before doesn't count for this search
        this.#late = null;
        let gone = false;
        const { pause, hold } = MEANING_RULES;
        const timer = setTimeout(() => {
          void import('./meaning.svelte')
            .then(async ({ meaning }) => {
              const hits = await meaning.search(text);
              // Only a search that ran by meaning (none without a model or an index) counts.
              if (!gone && meaning.searchable) noteUsage('search_meaning');
              return hits;
            })
            .then((hits) => {
              if (gone) return;
              this.#found = { text, hits };
            })
            .catch(() => {
              if (!gone) this.#found = { text, hits: [] };
            });
        }, pause);
        const late = setTimeout(() => (this.#late = text), hold);
        return () => {
          gone = true;
          clearTimeout(timer);
          clearTimeout(late);
        };
      });
    });
  }

  /** The related tasks' IDs for `text`, best first: none until they came for that very text */
  idsFor(text: string): string[] {
    const found = this.#found;
    return found && found.text === text.trim() ? found.hits.map((h) => h.id) : [];
  }

  /**
   * Whether the list for `text` can show: its related tasks are in, or none will come, or the
   * hold gave up on them. Always true for null (nothing asked), or while search by meaning can't
   * search (off, or no model yet: word results don't wait for nothing).
   */
  settled(text: string | null): boolean {
    if (text === null) return true;
    const t = text.trim();
    return (
      !this.#meaning?.searchable || t.length < 3 || this.#found?.text === t || this.#late === t
    );
  }

  /**
   * What a related task matched by, for `text` (`why`); null when it didn't come by meaning, or
   * the task changed since it was indexed (its row may be another piece now)
   */
  why(text: string, task: Task): RelatedWhy | null {
    const found = this.#found;
    if (!found || found.text !== text.trim()) return null;
    const hit = found.hits.find((h) => h.id === task.id);
    if (!hit || hit.key !== textsOf(task).key) return null;
    const piece = taskPieces(task)[hit.row];
    return piece ? { ...piece, score: hit.score } : null;
  }

  /**
   * The related tasks to show after the rows `shown` (their IDs) for `text`: fuse.ts relatedRows,
   * `extra` at most and fewer as the rules say (`withWords`, `alone`).
   */
  rowsAfter<T>(
    text: string,
    shown: string[],
    get: (id: string) => T | undefined,
    keep: (t: T) => boolean,
    extra: number,
  ): T[] {
    const { withWords, alone } = MEANING_RULES;
    const most = Math.min(extra, shown.length ? withWords : alone);
    return most ? relatedRows(shown, this.idsFor(text), get, keep, most) : [];
  }
}
