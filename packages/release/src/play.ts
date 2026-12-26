/**
 * Google Play's internal testing (RDNowZFa): every release's App Bundles go there, the phone's
 * (`ensydo-<version>-<short>-play.aab`) to the internal track and the watch's (`…-wear.aab`, only
 * in releases that built it: src/wear.ts) to the Wear OS internal track. Builds move on to closed
 * testing and production by hand, in the Play Console.
 *
 * release.yml's `play` job (after `android`, which attaches the bundles) runs `play-upload <tag>`
 * (gh-release.ts; again with "Re-run failed jobs" when Play was down): it downloads the release's
 * bundles and, per bundle, opens an edit with the Play
 * Developer API (androidpublisher v3), uploads the bundle unless Play has its versionCode already
 * (a rerun), sets the track's release (named after the version, `completed`: internal testing has
 * no review, with the changes as its notes) and commits. DRY=1 validates the edit and deletes it
 * instead of committing.
 *
 * `play-first` (release.yml with play-only=true) puts only a commit's phone bundle there before its
 * release exists, and `play-cert` says which key Play signs it with (docs/native-switch.md).
 *
 * The key: a service account's JSON key, base64, in the secret PLAY_SERVICE_ACCOUNT_B64; without
 * it a release's step says so and does nothing (forks, self-hosters). The API calls are in
 * play-google.ts, loaded only here, so the other release steps stay on Node's built-ins.
 */
import {
  createReadStream,
  createWriteStream,
  mkdtempSync,
  readdirSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebStream } from 'node:stream/web';
import { setTimeout as delay } from 'node:timers/promises';
import { createGunzip } from 'node:zlib';
import { backoff, type Release, transient } from './common.ts';
import { NATIVE_TITLE } from './release-notes.ts';
import { versionCode, WEAR_AAB } from './wear.ts';

/** The Play app */
export const PACKAGE = 'com.ensydo.app';

/**
 * The native Android app (apps/android/native): a Play app of its own beside PACKAGE. Its bundle
 * isn't on the version release (it is on the pre-release `native`): `play-native` uploads it from
 * the signing job's files (uploadNative).
 */
export const NATIVE_PACKAGE = 'com.ensydo.nativeapp';

/** Play's limit on one language's release notes */
export const NOTES_MAX = 500;

const PHONE_AAB = /^ensydo-\d+\.\d+\.\d+(?:\+\d+)?-[0-9a-f]{7,40}-play\.aab$/;

export type Kind = 'phone' | 'wear' | 'native';

export interface Bundle {
  kind: Kind;
  name: string;
  /** Its versionCode: the release's build number (`ensydo-build:`), the watch's offset added */
  code: number;
}

/**
 * The internal testing track of each kind, in the order they are looked for in the app's tracks:
 * the API documents `qa` and `wear:qa`, the Console and older clients say `internal`.
 */
const TRACKS: Record<Kind, string[]> = {
  phone: ['internal', 'qa'],
  wear: ['wear:internal', 'wear:qa'],
  native: ['internal', 'qa'],
};

/** The release's bundles, phone first, with their versionCodes from its text */
export function bundlesOf(r: Pick<Release, 'tag_name' | 'body' | 'assets'>): Bundle[] {
  const m = /^ensydo-build: (\d+)\s*$/m.exec(r.body);
  const out: Bundle[] = [];
  const phone = r.assets.find((a) => PHONE_AAB.test(a.name));
  const wear = r.assets.find((a) => WEAR_AAB.test(a.name));
  if ((phone || wear) && !m) throw new Error(`${r.tag_name}'s text has no ensydo-build line`);
  if (phone) out.push({ kind: 'phone', name: phone.name, code: Number(m![1]) });
  if (wear) out.push({ kind: 'wear', name: wear.name, code: versionCode(Number(m![1])) });
  return out;
}

/**
 * The kind's internal track among the app's tracks; when the list has neither name (Play may leave
 * out a track that never had a release), the first, so tracks.update gives Play's own answer.
 */
export function trackFor(kind: Kind, tracks: string[]): string {
  return TRACKS[kind].find((n) => tracks.includes(n)) ?? TRACKS[kind][0]!;
}

/** Scopes whose changes users of the app don't see (the release tooling, the website, other apps) */
const UNSEEN = new Set(['release', 'e2e', 'ci', 'site', 'deploy', 'desktop', 'extension', 'cli']);

/** A task code (`RDNowZFa`, `3sjHeZGe`): 8 letters or digits, a digit or a capital past the first */
const isCode = (s: string) => /^[A-Za-z0-9]{8}$/.test(s) && /\d|.[A-Z]/.test(s);

/** The line without its trailing task codes (`… (aT1LO9WT, 4916343a)`) */
function withoutCodes(line: string): string {
  const m = /\s*\(([^()]+)\)$/.exec(line);
  return m && m[1]!.split(', ').every(isCode) ? line.slice(0, m.index) : line;
}

/**
 * The release notes for Play, in English (the release's text has no German): the changes the
 * app's users see, as plain lines without scopes, task codes or markdown, cut at a whole line to
 * NOTES_MAX. A release with none says so in one line. What only the native app has
 * (release-notes.ts NATIVE_TITLE, its last section) is left out for the main app and comes first
 * for the native one; without that section, once it is the main app, everything is the main app's.
 */
export function playNotes(body: string, version: string, app: 'main' | 'native' = 'main'): string {
  // The changes users see: up to the first fold (the internal changes, release-notes.ts).
  const seen = (body.split(/^## Changes since .*$/m)[1] ?? '').split(/^<details>/m)[0]!;
  const [everyone = '', native = ''] = seen.split(`### ${NATIVE_TITLE}\n`);
  const changes = app === 'native' ? `${native}\n${everyone}` : everyone;
  const lines: string[] = [];
  for (const raw of changes.split('\n')) {
    const m = /^- (?:\*\*([\w-]+):\*\* )?(.+)$/.exec(raw.trim());
    if (!m || (m[1] && UNSEEN.has(m[1]))) continue;
    const text = withoutCodes(m[2]!)
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*`_]/g, '')
      .trim();
    if (text) lines.push(`• ${text.charAt(0).toUpperCase()}${text.slice(1)}`);
  }
  if (!lines.length) return `Ensydo ${version}: small fixes and improvements.`;
  const more = '• …and more';
  let out = '';
  for (const [i, l] of lines.entries()) {
    const next = out ? `${out}\n${l}` : l;
    const rest = i < lines.length - 1 ? `\n${more}` : '';
    if ((next + rest).length > NOTES_MAX) return out ? `${out}\n${more}` : l.slice(0, NOTES_MAX);
    out = next;
  }
  return out;
}

/** What a track's release is set to */
export interface TrackRelease {
  name: string;
  versionCodes: string[];
  status: 'completed';
  releaseNotes: { language: string; text: string }[];
}

/** The Play Developer API's edits, as the upload uses them (play-google.ts; fakes in tests) */
export interface Edits {
  /** A new edit's ID */
  insert(): Promise<string>;
  /** The versionCodes of the app's bundles */
  bundles(edit: string): Promise<number[]>;
  /** Uploads a bundle; its versionCode */
  upload(edit: string, file: string): Promise<number>;
  /** The app's track names */
  tracks(edit: string): Promise<string[]>;
  setTrack(edit: string, track: string, release: TrackRelease): Promise<void>;
  /** Uploads the R8 mapping (plain text) of the bundle with versionCode `code` */
  deobfuscation(edit: string, code: number, file: string): Promise<void>;
  validate(edit: string): Promise<void>;
  commit(edit: string): Promise<void>;
  remove(edit: string): Promise<void>;
}

export interface PublishOpts {
  version: string;
  notes: string;
  dry: boolean;
  log: (line: string) => void;
}

/** Play's answer to a bundle whose versionCode it already took once */
export const usedBefore = (err: unknown) =>
  /\bversion code\b.*\balready been used\b/i.test(messageOf(err));

/** One bundle onto its internal track, in an edit of its own (a watch failure keeps the phone's) */
export async function publish(
  edits: Edits,
  b: Bundle & { file: string; mapping?: string },
  o: PublishOpts,
): Promise<void> {
  const edit = await edits.insert();
  try {
    // Before the upload: tens of MB for nothing when the track is wrong.
    const listed = await edits.tracks(edit);
    const track = trackFor(b.kind, listed);
    if (!listed.includes(track)) o.log(`${track} isn't among ${listed.join(', ')}: trying it`);
    if ((await edits.bundles(edit)).includes(b.code))
      o.log(`${b.name}: Play has versionCode ${b.code} already, not uploading it again`);
    else {
      const code = await edits.upload(edit, b.file).catch((err: unknown) => {
        // The list above has only the app's "current" bundles: one Play took before (an earlier
        // build of the same commit) and doesn't list still goes onto the track.
        if (usedBefore(err)) return null;
        throw err;
      });
      if (code !== null && code !== b.code)
        throw new Error(`${b.name} is versionCode ${code}, the release says ${b.code}`);
      o.log(
        code === null
          ? `::warning::${b.name}: Play took versionCode ${b.code} before, using that bundle`
          : `${b.name}: uploaded, versionCode ${code}`,
      );
    }
    // Again on a rerun: Play keeps one mapping per versionCode, the new one replaces it.
    if (b.mapping) {
      await edits.deobfuscation(edit, b.code, b.mapping);
      o.log(`${b.name}: R8 mapping uploaded`);
    }
    await edits.setTrack(edit, track, {
      name: o.version,
      versionCodes: [String(b.code)],
      status: 'completed',
      releaseNotes: [{ language: 'en-US', text: o.notes }],
    });
    if (o.dry) {
      await edits.validate(edit);
      await edits.remove(edit);
      o.log(`DRY: ${b.name} would go to ${track} as ${o.version} (edit validated and deleted)`);
    } else {
      await edits.commit(edit);
      o.log(`${b.name}: on ${track} as ${o.version}`);
    }
  } catch (err) {
    await edits.remove(edit).catch(() => {});
    throw err;
  }
}

/** Downloads a release file (`url`: its browser_download_url) to `dir`, tried again like the API calls */
export async function download(
  url: string,
  token: string,
  dir: string,
  name: string,
  f: typeof fetch = fetch,
  { tries = 5, wait = delay }: { tries?: number; wait?: (ms: number) => Promise<unknown> } = {},
): Promise<string> {
  let res: Response | null;
  for (let n = 1; ; n++) {
    res = await f(url, { headers: { Authorization: `token ${token}` } }).catch(() => null);
    if ((res?.ok && res.body) || n === tries || (res && !transient(res.status))) break;
    await wait(backoff(n));
  }
  if (!res?.ok || !res.body) throw new Error(`GET ${url}: ${res?.status ?? 'no answer'}`);
  const file = join(dir, name);
  await pipeline(Readable.fromWeb(res.body as WebStream), createWriteStream(file));
  return file;
}

/** The error's message only: a client's error object can carry its request, tokens included */
export const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

export interface UploadDeps {
  /** The release's bundles' source */
  release: (tag: string) => Promise<Release | null>;
  /** The base64 service-account key; empty: not set */
  key: string | undefined;
  /** The API for the key (play-google.ts) */
  edits: (key: string) => Promise<Edits>;
  fetchFile: (url: string, dir: string, name: string) => Promise<string>;
  dry: boolean;
  log: (line: string) => void;
}

/**
 * The step (`play-upload <tag>`): the release's bundles onto Play's internal tracks. Each bundle
 * is tried; the first failure is thrown once all were (the job goes red).
 */
export async function upload(tag: string, d: UploadDeps): Promise<'skipped' | 'none' | 'done'> {
  if (!d.key) {
    d.log('no PLAY_SERVICE_ACCOUNT_B64 secret: not uploading to Google Play');
    return 'skipped';
  }
  const rel = await d.release(tag);
  if (!rel) throw new Error(`no release ${tag}`);
  const bundles = bundlesOf(rel);
  if (!bundles.length) {
    d.log(`${tag} has no .aab attached (built without the upload key): nothing for Google Play`);
    return 'none';
  }
  const version = tag.replace(/^v/, '');
  const notes = playNotes(rel.body, version);
  d.log(`release notes (${notes.length} characters):\n${notes}`);
  const edits = await d.edits(d.key);
  const dir = mkdtempSync(join(tmpdir(), 'play-'));
  let failed: Error | null = null;
  for (const b of bundles) {
    try {
      const url = rel.assets.find((a) => a.name === b.name)?.browser_download_url;
      if (!url) throw new Error(`${b.name} has no download URL`);
      const file = await d.fetchFile(url, dir, b.name);
      await publish(edits, { ...b, file }, { version, notes, dry: d.dry, log: d.log });
    } catch (err) {
      const e = new Error(`Google Play, ${b.name}: ${messageOf(err)}`);
      d.log(e.message);
      failed ??= e;
    }
  }
  if (failed) throw failed;
  return 'done';
}

/** The native app's files in the signing job's directory (gh-release.ts NATIVE_FILE) */
const NATIVE_AAB = /^ensydo-native-(\d+\.\d+\.\d+(?:\+\d+)?)-[0-9a-f]{7}\.aab$/;

/** Play's answer while the app isn't in the Play Console yet (its first bundle goes up by hand) */
export const notOnPlay = (err: unknown) => /\bpackage not found\b/i.test(messageOf(err));

export interface NativeDeps {
  /** The version release, for its notes and its build number */
  release: (tag: string) => Promise<Release | null>;
  key: string | undefined;
  /** The API for the key, on NATIVE_PACKAGE (play-google.ts) */
  edits: (key: string) => Promise<Edits>;
  dry: boolean;
  log: (line: string) => void;
}

/**
 * The step (`play-native <tag> <dir>`): the native app's signed bundle in `dir` (release.yml's
 * `android-native-sign` artifact) onto NATIVE_PACKAGE's internal track, with its R8 mapping, named
 * after the version like the phone's. Its versionCode is the release's build number, as the native
 * build was given it (ENSYDO_VERSION_CODE). Until the app exists in the Play Console, Play answers
 * "package not found": that is a skip, anything else fails.
 */
export async function uploadNative(
  tag: string,
  dir: string,
  d: NativeDeps,
): Promise<'skipped' | 'none' | 'done'> {
  if (!d.key) {
    d.log('no PLAY_SERVICE_ACCOUNT_B64 secret: not uploading to Google Play');
    return 'skipped';
  }
  const version = tag.replace(/^v/, '');
  const files = readdirSync(dir);
  const aabs = files.filter((f) => NATIVE_AAB.test(f));
  if (!aabs.length) {
    d.log(
      `no ensydo-native-*.aab in ${dir} (built without the upload key): nothing for Google Play`,
    );
    return 'none';
  }
  const name = aabs[0]!;
  if (aabs.length > 1 || NATIVE_AAB.exec(name)![1] !== version)
    throw new Error(`${dir} has ${aabs.join(', ')}, not one bundle of ${version}`);
  const rel = await d.release(tag);
  if (!rel) throw new Error(`no release ${tag}`);
  const m = /^ensydo-build: (\d+)\s*$/m.exec(rel.body);
  if (!m) throw new Error(`${tag}'s text has no ensydo-build line`);
  const notes = playNotes(rel.body, version, 'native');
  const mapName = name.replace(/\.aab$/, '-mapping.txt.gz');
  let mapping: string | undefined;
  if (files.includes(mapName)) {
    // Plain text for Play: the job keeps it gzipped.
    mapping = join(mkdtempSync(join(tmpdir(), 'play-native-')), 'mapping.txt');
    await pipeline(
      createReadStream(join(dir, mapName)),
      createGunzip(),
      createWriteStream(mapping),
    );
  } else d.log(`no ${mapName}: uploading the bundle without its R8 mapping`);
  const b = { kind: 'native' as const, name, code: Number(m[1]), file: join(dir, name), mapping };
  try {
    await publish(await d.edits(d.key), b, { version, notes, dry: d.dry, log: d.log });
  } catch (err) {
    if (notOnPlay(err)) {
      d.log(
        `${NATIVE_PACKAGE} isn't on Play yet: upload the first AAB in Play Console (${name}, on the pre-release \`native\`)`,
      );
      return 'skipped';
    }
    // No `cause`: a client's error object can carry its request, tokens included (messageOf).
    // eslint-disable-next-line preserve-caught-error
    throw new Error(`Google Play, ${name}: ${messageOf(err)}`);
  }
  return 'done';
}

export interface FirstDeps {
  key: string | undefined;
  edits: (key: string) => Promise<Edits>;
  /** The text the commit's release will have (gh-release.ts releaseText), for the notes */
  body: string;
  log: (line: string) => void;
}

/**
 * The step (`play-first <sha> <tag> <build> <dir>`): the phone's signed bundle in `dir`, and nothing
 * else, onto the main app's internal track before its release exists. The release of the same commit
 * afterwards finds the versionCode on Play and only sets the track again (`publish`). Asked for by
 * hand, so a missing key or bundle is an error, not a skip.
 */
export async function uploadFirst(
  o: { tag: string; sha: string; build: number; dir: string },
  d: FirstDeps,
): Promise<void> {
  if (!d.key) throw new Error('no PLAY_SERVICE_ACCOUNT_B64 secret: nothing went to Google Play');
  if (!Number.isInteger(o.build) || o.build <= 0) throw new Error(`${o.build} is no build number`);
  const version = o.tag.replace(/^v/, '');
  const name = `ensydo-${version}-${o.sha.slice(0, 7)}-play.aab`;
  const files = readdirSync(o.dir);
  if (files.length !== 1 || files[0] !== name)
    throw new Error(`${o.dir} has ${files.join(', ') || 'nothing'}, not only ${name}`);
  const notes = playNotes(d.body, version);
  d.log(`release notes (${notes.length} characters):\n${notes}`);
  try {
    const b = { kind: 'phone' as const, name, code: o.build, file: join(o.dir, name) };
    await publish(await d.edits(d.key), b, { version, notes, dry: false, log: d.log });
  } catch (err) {
    // No `cause`: a client's error object can carry its request, tokens included (messageOf).
    // eslint-disable-next-line preserve-caught-error
    throw new Error(`Google Play, ${name}: ${messageOf(err)}`);
  }
}

/** A certificate's SHA-256 as 64 lower-case hex digits, from hex (colons or not) or base64; else null */
export function fingerprint(s: string): string | null {
  const hex = s.trim().replaceAll(':', '').toLowerCase();
  if (/^[0-9a-f]{64}$/.test(hex)) return hex;
  if (!/^[\w+/-]{43}=?$/.test(s.trim())) return null;
  return Buffer.from(s.trim(), 'base64').toString('hex');
}

/** The certificates the server knows the app by, by their names (crates/ensydo-server/src/config.rs) */
export function knownCerts(
  config = join(import.meta.dirname, '../../../crates/ensydo-server/src/config.rs'),
): Map<string, string> {
  const text = readFileSync(config, 'utf8');
  return new Map(
    ['RELEASE_CERT_SHA256', 'OLD_RELEASE_CERT_SHA256'].map((name) => {
      const hex = fingerprint(
        new RegExp(`^pub const ${name}: &str = "([^"]*)";$`, 'm').exec(text)?.[1] ?? '',
      );
      if (!hex) throw new Error(`no ${name} in ${config}`);
      return [hex, name];
    }),
  );
}

export interface CertDeps {
  key: string | undefined;
  /** The certificateSha256Hash of each key Play signed the bundle's APKs with (generatedapks.list) */
  certs: (key: string, code: number) => Promise<string[]>;
  known: Map<string, string>;
  wait?: (ms: number) => Promise<unknown>;
}

/**
 * The step (`play-cert <build>`): which key Google Play signs the app with, read from the APKs it
 * made from the bundle `code`. `checked` false: Play gave no usable answer (no right to read it, no
 * APKs yet), which must never read as "the same key"; the step then fails.
 */
export async function signedBy(
  code: number,
  { key, certs, known, wait = delay }: CertDeps,
): Promise<{ checked: boolean; text: string }> {
  const not = (why: string) => ({
    checked: false,
    text: `Play's signing key: NOT CHECKED (${why.replace(/\s+/g, ' ')}). It's in the Play Console under App integrity.`,
  });
  if (!key) return not('no PLAY_SERVICE_ACCOUNT_B64 secret');
  let found: string[] = [];
  let why = '';
  // Play may still be making the APKs of a bundle it just took.
  for (let n = 1; n <= 6; n++) {
    why = 'Play lists no APKs of this version';
    try {
      found = await certs(key, code);
    } catch (err) {
      why = messageOf(err);
      if (/\bpermissions?\b|\bforbidden\b|\bunauthori[sz]ed\b/i.test(why)) break;
    }
    if (found.length) break;
    if (n < 6) await wait(20_000);
  }
  if (!found.length) return not(why);
  const lines: string[] = [];
  for (const raw of new Set(found)) {
    const hex = fingerprint(raw);
    if (!hex) return not(`Play's answer isn't a SHA-256: ${JSON.stringify(raw.slice(0, 100))}`);
    const name = known.get(hex);
    lines.push(
      `${hex.toUpperCase().match(/../g)!.join(':')} is ${name ?? 'ANOTHER certificate, neither RELEASE_CERT_SHA256 nor OLD_RELEASE_CERT_SHA256'}`,
    );
  }
  const several = lines.length > 1 ? `${lines.length} keys. ` : '';
  return { checked: true, text: `Play's signing key: ${several}${lines.join('; ')}` };
}
