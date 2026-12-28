import { Unzip, UnzipInflate } from 'fflate';
import type { TickTickList, TickTickTask } from './ticktick';

/**
 * Reading Google Tasks from a Google Takeout export (takeout.google.com, Tasks only: a zip with
 * `Takeout/Tasks/Tasks.json`). Pure apart from reading the file, so it can be tested; `import.ts`
 * turns the result into lists and tasks, like a TickTick backup.
 *
 * - Task lists are lists, tasks with a `parent` its subtasks, in `position` order.
 * - `notes` is the description, with the task's links (e.g. the Gmail message it came from)
 *   below it; `due` is a date (Google Tasks keeps no time in it); completed stays completed, at
 *   its time.
 * - Deleted and hidden (cleared) tasks are left out.
 */

interface GoogleTask {
  id?: string;
  title?: string;
  notes?: string;
  parent?: string;
  position?: string;
  status?: string;
  due?: string;
  completed?: string;
  updated?: string;
  deleted?: boolean;
  hidden?: boolean;
  links?: { type?: string; description?: string; link?: string }[];
}

interface GoogleTaskList {
  title?: string;
  items?: GoogleTask[];
}

export class NotGoogleTasksError extends Error {
  constructor() {
    super('Not a Google Tasks export');
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';

/**
 * A task as the file has it, only its fields of the right type: a broken or hand-edited file can
 * hold anything (`null` for a task, a number for a title), which crashed the import instead of
 * reading what's there (u6vvre0Z).
 */
function taskOf(t: Record<string, unknown>): GoogleTask {
  return {
    id: str(t.id),
    title: str(t.title),
    notes: str(t.notes),
    parent: str(t.parent),
    position: str(t.position),
    status: str(t.status),
    due: str(t.due),
    completed: str(t.completed),
    updated: str(t.updated),
    deleted: t.deleted === true,
    hidden: t.hidden === true,
    links: Array.isArray(t.links)
      ? t.links
          .filter(isObject)
          .map((l) => ({ type: str(l.type), description: str(l.description), link: str(l.link) }))
      : undefined,
  };
}

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(Date.parse(s));

/** The links Google attached ("email": the message the task was made from), as Markdown lines */
function linkLines(links: GoogleTask['links']): string[] {
  return (links ?? []).flatMap((l) => {
    const url = l.link?.trim();
    if (!url || !/^https?:\/\//i.test(url)) return [];
    const text = (l.description?.trim() || url).replace(/([[\]\\])/g, '\\$1');
    return [`[${text}](${url.replace(/[()\s]/g, encodeURIComponent)})`];
  });
}

/** Reads the text of a `Tasks.json`. Throws NotGoogleTasksError if it isn't one. */
export function parseGoogleTasks(text: string): TickTickList[] {
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new NotGoogleTasksError();
  }
  const root = json as { kind?: unknown; items?: unknown };
  if (!root || root.kind !== 'tasks#taskLists' || !Array.isArray(root.items))
    throw new NotGoogleTasksError();
  const now = new Date().toISOString();
  const lists: GoogleTaskList[] = root.items.filter(isObject).map((l) => ({
    title: str(l.title),
    items: Array.isArray(l.items) ? l.items.filter(isObject).map(taskOf) : [],
  }));
  return lists.map((l, li) => {
    const items = (l.items ?? []).filter(
      (t) => t && !t.deleted && !t.hidden && (t.title?.trim() || t.notes?.trim()),
    );
    // Positions are zero-padded numbers, among siblings: as strings they sort right (as numbers
    // they're too long for a double). Ties keep the file's order.
    const sorted = items
      .map((t, i) => ({ t, i }))
      .sort((a, b) => {
        const pa = a.t.position ?? '';
        const pb = b.t.position ?? '';
        return pa.length - pb.length || (pa < pb ? -1 : pa > pb ? 1 : a.i - b.i);
      });
    const tasks = sorted.map(({ t }, order): TickTickTask => {
      const notes = t.notes?.trim() ?? '';
      const ownTitle = t.title?.trim();
      const first = notes.split('\n')[0]!;
      const title = ownTitle || first.slice(0, 200);
      // Without a title the first line is it; one that's cut to fit stays whole in the notes.
      const rest = title === first ? notes.slice(first.length).trim() : notes;
      const body = [ownTitle ? notes : rest]
        .concat(linkLines(t.links))
        .filter(Boolean)
        .join('\n\n');
      const done = t.status === 'completed';
      const completedAt =
        [t.completed, t.updated].find((s): s is string => !!s && isDate(s)) ?? now;
      return {
        key: t.id || `${li}:${order}`,
        parentKey: t.parent || null,
        kind: 'task',
        title,
        body,
        completedAt: done ? new Date(completedAt).toISOString() : null,
        cancelled: false,
        // The date as Google shows it: it stores it as midnight UTC.
        start: t.due && isDate(t.due) ? { date: t.due.slice(0, 10), time: null } : null,
        reminders: [],
        repeat: null,
        priority: 0,
        tags: [],
        section: null,
        checklist: null,
        order,
        pinnedAt: null,
      };
    });
    return { name: l.title?.trim() || 'Google Tasks', folder: null, sections: [], tasks };
  });
}

/** Any JSON file: Takeout localises its folder names, so the content says which is Tasks */
const isJson = (name: string) => /\.json$/i.test(name);
/** More than any real Tasks.json; a bigger entry isn't read */
const MAX_JSON = 64 * 1024 * 1024;

/**
 * Reads a Takeout zip, or a `Tasks.json` taken out of it. The zip is read as a stream and only
 * its JSON files are unpacked, so a Takeout with more than Tasks in it doesn't fill the memory.
 */
export async function readGoogleTasks(file: Blob): Promise<TickTickList[]> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const zip = head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  if (!zip) return parseGoogleTasks(await file.text());

  const found: Uint8Array[][] = [];
  let failed = false;
  const unzip = new Unzip((entry) => {
    if (!isJson(entry.name)) return;
    const parts: Uint8Array[] = [];
    let size = 0;
    entry.ondata = (err, chunk, final) => {
      if (err) return void (failed = true);
      size += chunk.length;
      if (size > MAX_JSON) return void entry.terminate();
      parts.push(chunk);
      if (final) found.push(parts);
    };
    entry.start();
  });
  unzip.register(UnzipInflate);
  try {
    const reader = file.stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      unzip.push(value);
    }
    unzip.push(new Uint8Array(0), true);
  } catch {
    throw new NotGoogleTasksError();
  }
  if (failed) throw new NotGoogleTasksError();
  // The first JSON in it that is a Tasks export (Takeout adds others, e.g. an archive index).
  for (const parts of found) {
    try {
      return parseGoogleTasks(await new Blob(parts as BlobPart[]).text());
    } catch {
      // not this one
    }
  }
  throw new NotGoogleTasksError();
}
