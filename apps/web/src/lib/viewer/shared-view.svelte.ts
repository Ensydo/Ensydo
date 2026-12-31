import {
  openViewLink,
  openViewRecords,
  project,
  viewLinkSecret,
  ViewLinkError,
  type Attachment,
  type LocalRecord,
  type View,
  type ViewLinkContent,
  type ViewLinkLayout,
  type ViewPage,
} from '@ensydo/kernel';
import { endFileWorker, openFile } from '../file-worker';

/**
 * A list opened by its read-only link (`/s/<token>#<secret>`, core view-links.ts): no account,
 * no local database, nothing stored. The secret comes from the fragment, the blob and the list's
 * ciphertexts from the server by the token; everything is opened here, in memory, and kept up to
 * date while the page is open (the server's event stream, and a fetch now and then).
 */

export type SharedState = 'loading' | 'ready' | 'incomplete' | 'gone' | 'offline';

/** How often it fetches again without being told (the stream may be cut by a proxy) */
const POLL_MS = 60_000;

class Gone extends Error {}

export class SharedView {
  state = $state<SharedState>('loading');
  /** The list as the app would build it from these records */
  view = $state.raw<View | null>(null);
  /** The people the link names, by user ID */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole, never changed
  people = $state.raw<ReadonlyMap<string, ViewLinkContent['people'][number]>>(new Map());
  owner = $state<string | null>(null);
  /** How the owner picked the list to show (list or board), or null: as the list's own layout */
  layout = $state<ViewLinkLayout | null>(null);
  /** When it last fetched what's new (ms) */
  updatedAt = $state(0);

  #secret: Uint8Array | null = null;
  #content: ViewLinkContent | null = null;
  #sealed = '';
  #cursor = 0;
  /** The records as the server has them, to open again when the link's keys change */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- private, never read reactively
  #raw = new Map<string, ViewPage['records'][number]>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- private, `view` is what's shown
  #opened = new Map<string, LocalRecord>();
  #events: EventSource | null = null;
  #timer: ReturnType<typeof setInterval> | undefined;
  #fetching: Promise<void> | null = null;
  #again = false;

  constructor(
    readonly token: string,
    private readonly fragment: string,
  ) {}

  /** Opens it (again, after an error): the first page load counts as an open on the server. */
  async start(): Promise<void> {
    this.state = 'loading';
    this.#secret = await viewLinkSecret(this.fragment);
    if (!this.#secret) {
      this.state = 'incomplete';
      return;
    }
    await this.refresh();
    // (refresh set it)
    if ((this.state as SharedState) !== 'ready') return;
    this.#listen();
  }

  stop() {
    this.#events?.close();
    this.#events = null;
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /** Fetches what's new; one at a time, and once more if asked meanwhile. */
  refresh(): Promise<void> {
    if (this.#fetching) {
      this.#again = true;
      return this.#fetching;
    }
    this.#fetching = (async () => {
      do {
        this.#again = false;
        await this.#fetch();
      } while (this.#again && this.state === 'ready');
    })().finally(() => (this.#fetching = null));
    return this.#fetching;
  }

  async #fetch() {
    try {
      let more = true;
      let changed = false;
      while (more) {
        const page = await this.#page();
        changed = (await this.#take(page)) || changed;
        more = page.more;
      }
      if (changed || !this.view) this.view = project(this.#opened.values());
      this.updatedAt = Date.now();
      this.state = 'ready';
    } catch (err) {
      if (err instanceof Gone) {
        this.state = 'gone';
        this.#clear();
      } else if (err instanceof ViewLinkError) {
        // The secret doesn't open it: a cut or changed link.
        this.state = 'incomplete';
        this.#clear();
      } else if (this.state !== 'ready') this.state = 'offline';
    }
  }

  async #page(): Promise<ViewPage> {
    const first = this.#cursor === 0 && !this.#content && this.state === 'loading';
    const query = this.#cursor ? `?since=${this.#cursor}&again` : first ? '' : '?again';
    const res = await fetch(`/api/view/${encodeURIComponent(this.token)}${query}`, {
      cache: 'no-store',
      credentials: 'omit',
    });
    if (res.status === 404) throw new Gone();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as ViewPage;
  }

  /** A page in: whether what's shown changed. */
  async #take(page: ViewPage): Promise<boolean> {
    let reopen = false;
    if (page.sealed !== this.#sealed) {
      this.#content = await openViewLink(this.#secret!, page.sealed, {
        space: page.space,
        link: page.link,
      });
      this.#sealed = page.sealed;
      this.owner = this.#content.owner;
      this.layout = this.#content.layout ?? null;
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole, never changed
      this.people = new Map(this.#content.people.map((p) => [p.id, p]));
      reopen = this.#opened.size > 0;
    }
    for (const id of page.purged) {
      this.#raw.delete(id);
      this.#opened.delete(id);
    }
    for (const r of page.records) this.#raw.set(r.id, r);
    this.#cursor = page.cursor;
    // New keys: everything again (records that waited for them open now); else only what came.
    const opening = reopen ? [...this.#raw.values()] : page.records;
    if (reopen) this.#opened.clear();
    for (const r of await openViewRecords(this.#content!, opening)) this.#opened.set(r.id, r);
    return reopen || page.records.length > 0 || page.purged.length > 0;
  }

  #listen() {
    this.stop();
    if ('EventSource' in globalThis) {
      const events = new EventSource(`/api/view/${encodeURIComponent(this.token)}/events`);
      events.addEventListener('sync', () => void this.refresh());
      // Connected again after a break: what changed meanwhile.
      let first = true;
      events.addEventListener('ready', () => {
        if (!first) void this.refresh();
        first = false;
      });
      this.#events = events;
    }
    this.#timer = setInterval(() => void this.refresh(), POLL_MS);
  }

  #clear() {
    this.stop();
    endFileWorker();
    this.view = null;
    this.#raw.clear();
    this.#opened.clear();
    this.#content = null;
  }

  /** A person's name as the link names them, or null */
  nameOf = (userId: string | null | undefined): string | null =>
    (userId && this.people.get(userId)?.name) || null;

  /** A file of the list, decrypted here */
  file(a: Attachment): Promise<Blob> {
    const load = async () => {
      const res = await fetch(
        `/api/view/${encodeURIComponent(this.token)}/files/${encodeURIComponent(a.id)}`,
        { cache: 'no-store', credentials: 'omit' },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    };
    return openFile(load, a.key, a.type);
  }
}
