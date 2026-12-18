/**
 * A version's text on GitHub (61hozKcS), for the people who read it: where to get the apps and how
 * to install them first, then what changed for them; the internal changes folded away under it, and
 * last, folded too, the lines meant for tools (`ensydo-build: <n>`, which the server and Play read,
 * crates/ensydo-server/src/releases.rs and play.ts).
 */
import {
  breaking,
  NOTE_TITLES,
  parse,
  sortForNotes,
  type Commit,
  type NoteGroup,
} from './conventional.ts';
import { TOOLING_SCOPES, withoutCodes } from './changelog.ts';

/** The site's download page: every app, each with its install steps (apps/site, views/Download.astro) */
export const DOWNLOADS = 'https://ensydo.com/download/';
const APP = 'https://app.ensydo.com';

/** Whether a commit is internal: an internal type or git's own subject, or the maintainers' tooling (unless breaking) */
function internal(c: Commit): boolean {
  const scope = parse(c.subject)?.scope;
  if (scope && TOOLING_SCOPES.has(scope) && !breaking(c)) return true;
  return sortForNotes([c]).internal === 1;
}

/** A section folded away: GitHub renders `<details>`, the Markdown inside needs blank lines around it */
const folded = (summary: string, body: string) =>
  `<details>\n<summary>${summary}</summary>\n\n${body}\n\n</details>`;

/**
 * The changes for readers: Breaking changes, Features, Fixes, Performance and subjects from before
 * the convention, without the task codes (they point at a private tracker) and without the
 * maintainers' tooling (unless breaking: self-hosters and forks need those); then every other
 * commit's subject, task codes left out, folded away. '' without commits.
 */
export function changes(commits: Commit[]): string {
  const { groups } = sortForNotes(commits.filter((c) => !internal(c)));
  const inside = commits.filter(internal);
  const parts = (Object.keys(NOTE_TITLES) as NoteGroup[])
    .filter((k) => groups[k].length)
    .map(
      (k) =>
        `### ${NOTE_TITLES[k]}\n\n${groups[k].map((l) => `- ${l.scope ? `**${l.scope}:** ` : ''}${withoutCodes(l.text)}`).join('\n')}`,
    );
  if (commits.length && !parts.length) parts.push("Nothing you'll notice: internal changes only.");
  if (inside.length)
    parts.push(
      folded(
        `Internal changes (${inside.length}): tests, refactoring, tooling, docs`,
        inside.map((c) => `- ${withoutCodes(c.subject)}`).join('\n'),
      ),
    );
  return parts.join('\n\n');
}

export interface ReleaseInfo {
  /** `1.2.3` */
  version: string;
  sha: string;
  /** The tag before it, '' for none */
  prev: string;
  /** The server image's name, without the version */
  image: string;
  /** The repo's web page */
  web: string;
  build: number;
  commits: Commit[];
}

/** The release text: how to get it, what changed, then (folded) the build's data, `ensydo-build: <n>` last. */
export function releaseNotes(r: ReleaseInfo): string {
  // `Changes since …`: Play's notes are read from under it (play.ts).
  const since = `Changes since ${r.prev || 'the start'}`;
  return `## Get Ensydo ${r.version}

Every app is on **[ensydo.com/download](${DOWNLOADS})**, with its install steps. In short:

- **Android:** download the phone \`-play.apk\` below (not \`-wear.apk\`, the watch's) and open it; allow your browser to install apps when Android asks, and if Play Protect doesn't know the app yet: More details, Install anyway. The app then offers each new version itself.
- **Windows:** run the \`-setup.exe\`. It installs just for you, no admin needed; a newer one installs over it and keeps your data.
- **Linux** (x86_64, Wayland): the \`.flatpak\`: open it with your software centre, or \`flatpak install --user <file>\`.
- **Web:** [app.ensydo.com](${APP}) always runs the newest version; install it from your browser for its own window.
- **Browser extension:** \`ensydo-extension.zip\` for Chrome, Edge and Brave (unzip, chrome://extensions, Developer mode, Load unpacked); for Firefox \`ensydo-extension.xpi\` (signed by Mozilla) when it's below, else the download page has its steps.
- **Command line:** \`ensydo.mjs\`, with Node 24: \`node ensydo.mjs help\`.
- **Your own server:** the image \`${r.image}:${r.version}\` ([how](${r.web}/blob/main/deploy/README.md)).

## ${since}

${changes(r.commits) || 'No changes.'}

${folded(
  'Build data (for tools)',
  `Built from ${r.sha}; the server image \`${r.image}:${r.version}\` is the image this release's e2e run tested. The rolling release \`extension\` always has the newest browser extensions.

ensydo-build: ${r.build}`,
)}`;
}
