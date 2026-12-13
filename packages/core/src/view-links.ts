import * as v from 'valibot';
import { canonicalJson } from './canonical';
import { concat, fromUtf8, toBase64, utf8 } from './encoding';
import { newId } from './ids';
import { viewLinkRecordId } from './keys';
import { OLD_LABELS } from './legacy-labels';
import { setFields } from './merge';
import { rotateListKey, type Sharer } from './nesting';
import type { ViewLinkCreate, ViewLinkInfo, ViewLinkUpdate, ViewPage } from './protocol';
import {
  isPersonalOnly,
  PAYLOAD_SCHEMA,
  type ViewLinkFields,
  type ViewLinkPayload,
} from './schema';
import { sodium } from './sodium';
import { parseKeyId, type SyncEngine } from './sync/engine';
import { openRecords } from './sync/open';
import type { LocalRecord } from './sync/storage';
import { currentTime, randomBytes } from './host';

/**
 * Live read-only links to a list (docs/architecture/sharing.md, "Links"; docs/crypto-details.md,
 * "Links"). The owner's device makes three random values: the link's ID, a token (in the link's
 * path; the server keeps only its hash) and a 32-byte secret (in the link's fragment, which never
 * reaches the server). It seals the list's key versions and the names of the list's people with
 * the secret (XChaCha20-Poly1305, AAD naming the list and the link) and hands the server that
 * blob. Whoever has the whole link fetches the blob and the list's ciphertexts by the token and
 * opens them in the browser. Only the owner makes, changes and turns off a link; the secret stays
 * in a viewLink record in their personal space, so each of their devices can copy the link, seal
 * the blob again after a key rotation and turn it off. Turning it off (or its expiry) deletes it
 * on the server and gives the list a new key version.
 */

/** The AAD's domain: a blob opens only as this link of this list */
export const VIEW_LINK_DOMAIN = 'ensydo view link v1';

/** Someone in the list as the link shows them: never an email */
const PersonSchema = v.object({
  id: v.pipe(v.string(), v.maxLength(64)),
  name: v.optional(v.pipe(v.string(), v.maxLength(200))),
  initials: v.optional(v.pipe(v.string(), v.maxLength(8))),
  color: v.optional(v.pipe(v.string(), v.maxLength(40))),
});
export type ViewLinkPerson = v.InferOutput<typeof PersonSchema>;

/** What the blob holds */
const ContentSchema = v.object({
  list: v.string(),
  link: v.string(),
  /** The owner's user ID ("Shared by …") */
  owner: v.string(),
  /** The list's key versions, oldest first (base64) */
  keys: v.pipe(
    v.array(
      v.object({
        version: v.pipe(v.number(), v.integer(), v.minValue(1)),
        key: v.pipe(v.string(), v.base64()),
      }),
    ),
    v.minLength(1),
    v.maxLength(1000),
  ),
  people: v.pipe(v.array(PersonSchema), v.maxLength(1000)),
  /** How the page shows the list (the owner's pick); unset: as the list's own layout */
  layout: v.optional(v.picklist(['list', 'board'])),
});
export type ViewLinkContent = v.InferOutput<typeof ContentSchema>;
/** How a link shows its list */
export type ViewLinkLayout = 'list' | 'board';

/** Why a link can't be opened: `incomplete` (no or a cut secret), `broken` (doesn't open) */
export class ViewLinkError extends Error {
  constructor(readonly reason: 'incomplete' | 'broken') {
    super(`View link ${reason}`);
    this.name = 'ViewLinkError';
  }
}

const b64url = async (b: Uint8Array) => {
  const s = await sodium();
  return s.to_base64(b, s.base64_variants.URLSAFE_NO_PADDING);
};

/** The secret from a link's fragment (`#<secret>`, 43 base64url characters), or null */
export async function viewLinkSecret(fragment: string): Promise<Uint8Array | null> {
  const text = fragment.replace(/^#/, '').trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(text)) return null;
  const s = await sodium();
  try {
    const key = s.from_base64(text, s.base64_variants.URLSAFE_NO_PADDING);
    return key.length === s.crypto_aead_xchacha20poly1305_ietf_KEYBYTES ? key : null;
  } catch {
    return null;
  }
}

/** A new link's ID, token and secret */
export async function newViewLink(): Promise<{ link: string; token: string; secret: string }> {
  const s = await sodium();
  return {
    link: await newId(),
    token: await b64url(randomBytes(32)),
    secret: await b64url(randomBytes(s.crypto_aead_xchacha20poly1305_ietf_KEYBYTES)),
  };
}

/** The link as the owner copies it */
export const viewLinkUrl = (origin: string, token: string, secret: string) =>
  `${origin.replace(/\/$/, '')}/s/${token}#${secret}`;

const aad = (list: string, link: string, domain = VIEW_LINK_DOMAIN) =>
  utf8(`${domain}\0${list}\0${link}`);

/** Seals a blob with the link's secret: base64 of nonce ‖ ciphertext. */
export async function sealViewLink(secret: string, content: ViewLinkContent): Promise<string> {
  const key = await viewLinkSecret(secret);
  if (!key) throw new ViewLinkError('incomplete');
  const s = await sodium();
  const nonce = randomBytes(s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ct = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
    utf8(JSON.stringify(v.parse(ContentSchema, content))),
    aad(content.list, content.link),
    null,
    nonce,
    key,
  );
  return toBase64(concat(nonce, ct));
}

/**
 * Opens a blob as the server says it's for (`space`, `link`): it must name that list and link
 * both in its AAD and inside, so the server can't hand out another link's blob.
 */
export async function openViewLink(
  secret: Uint8Array,
  sealed: string,
  { space, link }: { space: string; link: string },
): Promise<ViewLinkContent> {
  const s = await sodium();
  try {
    const data = s.from_base64(sealed, s.base64_variants.ORIGINAL);
    const n = s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
    const decrypt = (domain: string) =>
      s.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        data.subarray(n),
        aad(space, link, domain),
        data.subarray(0, n),
        secret,
      );
    let plain: Uint8Array;
    try {
      plain = decrypt(VIEW_LINK_DOMAIN);
    } catch {
      // Sealed by a build before Ensydo's labels (an unreleased build); the owner's
      // next re-seal replaces it.
      plain = decrypt(OLD_LABELS.viewLink);
    }
    const content = v.parse(ContentSchema, JSON.parse(fromUtf8(plain)));
    if (content.list !== space || content.link !== link) throw new Error('Another link');
    return content;
  } catch {
    throw new ViewLinkError('broken');
  }
}

/**
 * Opens a page of the list's records with the link's keys, as local records (for `project`).
 * Records under a key the link doesn't have yet, of another space, that don't open, or of a type
 * that only belongs in a personal space are left out.
 */
export async function openViewRecords(
  content: ViewLinkContent,
  records: ViewPage['records'],
): Promise<LocalRecord[]> {
  const s = await sodium();
  const keys = new Map(
    content.keys.map((k) => [k.version, s.from_base64(k.key, s.base64_variants.ORIGINAL)]),
  );
  const jobs: { r: ViewPage['records'][number]; key: Uint8Array }[] = [];
  for (const r of records) {
    const at = parseKeyId(r.key_id);
    const key = at && at.spaceId === content.list ? keys.get(at.version) : undefined;
    if (key) jobs.push({ r, key });
  }
  const opened = await openRecords(
    jobs.map(({ r, key }) => ({
      address: { spaceId: content.list, id: r.id, keyId: r.key_id },
      key,
      data: s.from_base64(r.ciphertext, s.base64_variants.ORIGINAL),
    })),
  );
  const out: LocalRecord[] = [];
  opened.forEach((o, i) => {
    if (!('payload' in o) || isPersonalOnly(o.payload.type)) return;
    const { r } = jobs[i]!;
    out.push({
      id: r.id,
      spaceId: content.list,
      keyId: r.key_id,
      payload: o.payload,
      seq: r.seq,
      dirty: false,
      rev: 0,
      synced: null,
      pending: null,
    });
  });
  return out;
}

/** The server calls the owner's flows make; `packages/client` implements it */
export interface ViewLinksApi {
  /** The list's link on the server, or null */
  get(spaceId: string): Promise<ViewLinkInfo | null>;
  create(spaceId: string, req: ViewLinkCreate): Promise<void>;
  /** False when the server has no link for the list (turned off elsewhere) */
  update(spaceId: string, req: ViewLinkUpdate): Promise<boolean>;
  /** Deletes it; one that's gone already is fine */
  remove(spaceId: string): Promise<void>;
}

export interface LinkSharer extends Sharer {
  links: ViewLinksApi;
  /** The people a list's link names (owner and members, as this user knows their names) */
  people(listId: string): Promise<ViewLinkPerson[]>;
}

/** The list's link as this user's devices keep it, or null */
export async function viewLinkOf(
  engine: SyncEngine,
  listId: string,
): Promise<ViewLinkFields | null> {
  const r = await engine.personalRecord(await viewLinkRecordId(engine, listId));
  return r?.payload?.type === 'viewLink' ? r.payload.fields : null;
}

async function writeLink(engine: SyncEngine, listId: string, values: Partial<ViewLinkFields>) {
  const id = await viewLinkRecordId(engine, listId);
  const next = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) =>
    cur?.type === 'viewLink'
      ? setFields(cur, values, next)
      : ({
          type: 'viewLink',
          schema: PAYLOAD_SCHEMA,
          t: next(''),
          fields: { list: listId, link: '', token: '', secret: '', ...values },
        } as ViewLinkPayload),
  );
}

async function ownsList(s: Sharer, listId: string) {
  const space = (await s.engine.spaces()).find((x) => x.id === listId);
  return space?.kind === 'list' && space.role === 'owner';
}

/** What a list's link seals: every key version this device has, and the list's people */
async function contentOf(
  s: LinkSharer,
  listId: string,
  link: string,
  layout?: ViewLinkLayout,
): Promise<ViewLinkContent> {
  const keyId = await s.engine.currentKeyId(listId);
  const newest = keyId ? (parseKeyId(keyId)?.version ?? 0) : 0;
  const keys: ViewLinkContent['keys'] = [];
  for (let version = 1; version <= newest; version++) {
    const k = await s.engine.spaceKey(listId, version);
    if (k) keys.push({ version, key: await toBase64(k) });
  }
  if (!keys.length) throw new Error(`No key for list ${listId}`);
  const people = (await s.people(listId)).map((p) =>
    Object.fromEntries(Object.entries(p).filter(([, x]) => x !== undefined && x !== '')),
  ) as ViewLinkPerson[];
  return { list: listId, link, owner: s.me, keys, people, ...(layout ? { layout } : {}) };
}

/** Meta: what each list's blob was last sealed with on this device (`<link>:<hash>`) */
const SEALED = 'viewLinkSealed';

async function stamp(content: ViewLinkContent) {
  const s = await sodium();
  return `${content.link}:${s.to_hex(s.crypto_generichash(16, utf8(canonicalJson(content)), null))}`;
}

async function noteSealed(engine: SyncEngine, listId: string, mark: string) {
  await engine.storage.updateMeta(SEALED, (saved) =>
    JSON.stringify({ ...(JSON.parse(saved || '{}') as Record<string, string>), [listId]: mark }),
  );
}

async function sealedMark(engine: SyncEngine, listId: string): Promise<string | undefined> {
  return (JSON.parse((await engine.storage.getMeta(SEALED)) || '{}') as Record<string, string>)[
    listId
  ];
}

/**
 * Makes a list's link (the owner, online): returns its token and secret for `viewLinkUrl`.
 * `expiresAt`: ISO, or null for never.
 */
export async function createViewLink(
  s: LinkSharer,
  listId: string,
  expiresAt: string | null,
  layout?: ViewLinkLayout,
): Promise<{ token: string; secret: string }> {
  if (!(await ownsList(s, listId))) throw new Error('Only the owner makes a link to the list');
  const { link, token, secret } = await newViewLink();
  const content = await contentOf(s, listId, link, layout);
  await s.links.create(listId, {
    id: link,
    token,
    sealed: await sealViewLink(secret, content),
    expiresAt,
  });
  await writeLink(s.engine, listId, {
    list: listId,
    link,
    token,
    secret,
    expiresAt,
    off: false,
    rekeyed: false,
    ...(layout ? { layout } : {}),
  });
  await noteSealed(s.engine, listId, await stamp(content));
  return { token, secret };
}

/** Changes when a list's link stops working (the owner, online). */
export async function setViewLinkExpiry(s: LinkSharer, listId: string, expiresAt: string | null) {
  const cur = await viewLinkOf(s.engine, listId);
  if (!cur || cur.off) throw new Error('The list has no link');
  if (!(await s.links.update(listId, { expiresAt }))) {
    await writeLink(s.engine, listId, { off: true });
    throw new Error('The list has no link');
  }
  await writeLink(s.engine, listId, { expiresAt });
}

/**
 * Changes how a list's link shows it, list or board (the owner, online): the blob is sealed
 * again with it, so open pages switch with their next fetch.
 */
export async function setViewLinkLayout(s: LinkSharer, listId: string, layout: ViewLinkLayout) {
  const cur = await viewLinkOf(s.engine, listId);
  if (!cur || cur.off) throw new Error('The list has no link');
  await writeLink(s.engine, listId, { layout });
  const content = await contentOf(s, listId, cur.link, layout);
  if (!(await s.links.update(listId, { sealed: await sealViewLink(cur.secret, content) }))) {
    await writeLink(s.engine, listId, { off: true });
    throw new Error('The list has no link');
  }
  await noteSealed(s.engine, listId, await stamp(content));
}

/**
 * Turns a list's link off (the owner, online): it's deleted on the server, so it stops working
 * right away, then the list gets a new key version, sent to its members, so the old link's keys
 * read nothing written from now on (and, once re-encrypted, nothing at all).
 */
export async function turnOffViewLink(s: LinkSharer, listId: string): Promise<void> {
  await s.links.remove(listId);
  await writeLink(s.engine, listId, { off: true, rekeyed: false, token: '', secret: '' });
  await rotateListKey(s, listId);
  await writeLink(s.engine, listId, { rekeyed: true });
}

/**
 * After this user handed the list over (nesting.ts makeOwner, which made a new key version before
 * it): the server deletes its link then, so it's noted off here, its token and secret dropped.
 */
export async function viewLinkHandedOver(engine: SyncEngine, listId: string) {
  const link = await viewLinkOf(engine, listId);
  if (!link || (link.off && link.rekeyed)) return;
  await writeLink(engine, listId, { off: true, rekeyed: true, token: '', secret: '' });
}

/** A link the server no longer has: turned off here too, with a new key version of the list. */
async function goneFromServer(s: LinkSharer, listId: string) {
  await writeLink(s.engine, listId, { off: true, rekeyed: false, token: '', secret: '' });
  await rotateListKey(s, listId);
  await writeLink(s.engine, listId, { rekeyed: true });
}

/**
 * After each sync, on the owner's devices: turns off links that expired (like the owner turning
 * them off), notes links turned off elsewhere, finishes a rotation a turn-off didn't, and seals a
 * link's blob again when what it holds changed (a new key version, someone's name), so the link
 * never stands in the way of a rotation or a re-encryption. Returns how many links it changed.
 */
export async function maintainViewLinks(s: LinkSharer, now = currentTime()): Promise<number> {
  let done = 0;
  for (const space of await s.engine.spaces()) {
    if (space.kind !== 'list' || space.role !== 'owner') continue;
    try {
      const link = await viewLinkOf(s.engine, space.id);
      if (!link || (link.off && link.rekeyed)) continue;
      if (link.off) {
        await rotateListKey(s, space.id);
        await writeLink(s.engine, space.id, { rekeyed: true });
      } else if (link.expiresAt && Date.parse(link.expiresAt) <= now) {
        await turnOffViewLink(s, space.id);
      } else if (!space.link && !(await s.links.get(space.id))) {
        // Turned off on another device, expired by the server's clock (ahead of this one's), a
        // turn-off here that stopped right after the server deleted it, or lost by the server:
        // the list gets a new key all the same (once more when the other device made one).
        await goneFromServer(s, space.id);
      } else {
        const content = await contentOf(s, space.id, link.link, link.layout);
        const mark = await stamp(content);
        if ((await sealedMark(s.engine, space.id)) === mark) continue;
        const sealed = await sealViewLink(link.secret, content);
        if (await s.links.update(space.id, { sealed })) await noteSealed(s.engine, space.id, mark);
        else await goneFromServer(s, space.id);
      }
      done++;
    } catch {
      // Offline, or keys changing elsewhere: next time.
    }
  }
  return done;
}
