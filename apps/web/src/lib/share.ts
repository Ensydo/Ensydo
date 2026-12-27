import { oneLine } from './one-line';
import { plainTitle } from './links';

/** Shared content from the Android share sheet (Web Share Target), turned into a task. */
export interface Shared {
  title: string;
  text: string;
  url: string;
}

/** What's kept until it's saved */
interface StashedShare extends Shared {
  /** It came through a link to the app (/share), which any page can open: said, with Undo */
  fromLink?: boolean;
}

const SHARE_KEY = 'ensydo:share';
const MAX_TITLE = 500;
/** A link longer than this isn't put into the title (it's in the description) */
const MAX_LINK = 2000;

/** Keeps shared content for the app to pick up after login and unlock (this tab only). */
export function stashShare(params: URLSearchParams, fromLink = false) {
  const shared: StashedShare = {
    title: params.get('title') ?? '',
    text: params.get('text') ?? '',
    url: params.get('url') ?? '',
    ...(fromLink ? { fromLink } : {}),
  };
  if (shared.title || shared.text || shared.url) {
    sessionStorage.setItem(SHARE_KEY, JSON.stringify(shared));
  }
}

export function peekShare(): StashedShare | null {
  try {
    const raw = sessionStorage.getItem(SHARE_KEY);
    return raw ? (JSON.parse(raw) as StashedShare) : null;
  } catch {
    return null;
  }
}

export function clearShare() {
  sessionStorage.removeItem(SHARE_KEY);
}

/** A link's site, for a title when there is nothing else ("example.com") */
function host(link: string) {
  try {
    return new URL(link).hostname.replace(/^www\./, '');
  } catch {
    return link;
  }
}

const isLink = (text: string) => /^https?:\/\/\S+$/.test(text);

/**
 * A title that links: `[label](link)`, shown as the label. Brackets and line breaks would end the
 * Markdown link early, so they become parentheses and spaces.
 */
export function linkedTitle(label: string, link: string): string {
  const clean = oneLine(label.replace(/\[/g, '(').replace(/\]/g, ')'));
  return `[${clean}](${link})`;
}

/**
 * Title and description for a shared page or text. Apps put links in different places: Chrome
 * shares the page title as `title` and the link as `text`, others put both into `text`. The
 * first link is the one shared and the title links to it (the page's title, else the first line,
 * else the site's name); a link too long for a title goes into the description.
 */
export function sharedTask({ title, text, url }: Shared): { title: string; body: string } {
  const link = linkIn({ text, url });
  let rest = (link ? text.replace(link, '') : text).trim();
  let name = title.trim();
  if (!name) {
    const [first = '', ...more] = rest.split('\n');
    name = first.trim();
    rest = more.join('\n').trim();
  }
  if (isLink(name)) {
    // Another link isn't a title: it stays in the description.
    if (name !== link) rest = [name, rest].filter(Boolean).join('\n\n');
    name = '';
  }
  if (!name && link) name = host(link);
  if (name.length > MAX_TITLE) {
    rest = [name, rest].filter(Boolean).join('\n\n');
    name = `${name.slice(0, MAX_TITLE - 1)}…`;
  }
  return withLink(name, link, rest);
}

/** The link shared: apps put it in `url`, or somewhere in the text. */
function linkIn({ text, url }: Pick<Shared, 'text' | 'url'>): string {
  return url.trim() || /https?:\/\/\S+/.exec(text)?.[0] || '';
}

/** What was saved, in one line of plain words: its title, and where its link goes. */
export function sharedSummary(shared: Shared): string {
  const name = plainTitle(sharedTask(shared).title).trim();
  const link = linkIn(shared);
  const to = link ? host(link) : '';
  return [name, to].filter((part, i, all) => part && all.indexOf(part) === i).join(' · ');
}

/** A task's title linking to `link`, or the link at the top of the description when it's too long. */
export function withLink(
  title: string,
  link: string,
  body: string,
): { title: string; body: string } {
  if (!link) return { title, body };
  if (link.length > MAX_LINK) return { title, body: [link, body].filter(Boolean).join('\n\n') };
  return { title: linkedTitle(title, link), body };
}

/** Files shared from another app (Android share sheet), kept by the app until attached. */
export interface SharedFiles {
  id: string;
  title: string;
  text: string;
  /** The task they go into, once it's made (a retry attaches to it) */
  taskId: string | null;
  files: { path: string; name: string; type: string; size: number }[];
}

/** Where shared files come from: the Android app (lib/native); the web has none. */
export interface SharedFileSource {
  pending(): Promise<SharedFiles[]>;
  read(path: string): Promise<Uint8Array>;
  setTask(id: string, taskId: string): Promise<void>;
  /** Attached or given up on: the app deletes its copy. */
  done(id: string, path: string): Promise<void>;
}

let fileSource: SharedFileSource | null = null;
export const setSharedFileSource = (source: SharedFileSource) => (fileSource = source);
export const sharedFileSource = () => fileSource;

/** Title and description for shared files: the shared text if any, else the file names. */
export function sharedFilesTask(s: SharedFiles): { title: string; body: string } {
  if (s.title.trim() || s.text.trim()) return sharedTask({ title: s.title, text: s.text, url: '' });
  const names = s.files.map((f) => f.name);
  return { title: names.length === 1 ? names[0]! : names.join(', ').slice(0, MAX_TITLE), body: '' };
}
