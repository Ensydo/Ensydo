import { VIEW_LINK_DOMAIN, ViewLinkError } from '../data/view-links';
export { VIEW_LINK_DOMAIN, ViewLinkError };
import * as v from 'valibot';
import { type Sharer } from './nesting';
import type { ViewLinkCreate, ViewLinkInfo, ViewLinkUpdate, ViewPage } from './protocol';
import { type ViewLinkFields } from './schema';
import { type SyncEngine } from './sync/engine';
import type { LocalRecord } from './sync/storage';
/** Someone in the list as the link shows them: never an email */
declare const PersonSchema: v.ObjectSchema<
  {
    readonly id: v.SchemaWithPipe<
      readonly [v.StringSchema<undefined>, v.MaxLengthAction<string, 64, undefined>]
    >;
    readonly name: v.OptionalSchema<
      v.SchemaWithPipe<
        readonly [v.StringSchema<undefined>, v.MaxLengthAction<string, 200, undefined>]
      >,
      undefined
    >;
    readonly initials: v.OptionalSchema<
      v.SchemaWithPipe<
        readonly [v.StringSchema<undefined>, v.MaxLengthAction<string, 8, undefined>]
      >,
      undefined
    >;
    readonly color: v.OptionalSchema<
      v.SchemaWithPipe<
        readonly [v.StringSchema<undefined>, v.MaxLengthAction<string, 40, undefined>]
      >,
      undefined
    >;
  },
  undefined
>;
export type ViewLinkPerson = v.InferOutput<typeof PersonSchema>;
/** What the blob holds */
declare const ContentSchema: v.ObjectSchema<
  {
    readonly list: v.StringSchema<undefined>;
    readonly link: v.StringSchema<undefined>;
    /** The owner's user ID ("Shared by …") */
    readonly owner: v.StringSchema<undefined>;
    /** The list's key versions, oldest first (base64) */
    readonly keys: v.SchemaWithPipe<
      readonly [
        v.ArraySchema<
          v.ObjectSchema<
            {
              readonly version: v.SchemaWithPipe<
                readonly [
                  v.NumberSchema<undefined>,
                  v.IntegerAction<number, undefined>,
                  v.MinValueAction<number, 1, undefined>,
                ]
              >;
              readonly key: v.SchemaWithPipe<
                readonly [v.StringSchema<undefined>, v.Base64Action<string, undefined>]
              >;
            },
            undefined
          >,
          undefined
        >,
        v.MinLengthAction<
          {
            version: number;
            key: string;
          }[],
          1,
          undefined
        >,
        v.MaxLengthAction<
          {
            version: number;
            key: string;
          }[],
          1000,
          undefined
        >,
      ]
    >;
    readonly people: v.SchemaWithPipe<
      readonly [
        v.ArraySchema<
          v.ObjectSchema<
            {
              readonly id: v.SchemaWithPipe<
                readonly [v.StringSchema<undefined>, v.MaxLengthAction<string, 64, undefined>]
              >;
              readonly name: v.OptionalSchema<
                v.SchemaWithPipe<
                  readonly [v.StringSchema<undefined>, v.MaxLengthAction<string, 200, undefined>]
                >,
                undefined
              >;
              readonly initials: v.OptionalSchema<
                v.SchemaWithPipe<
                  readonly [v.StringSchema<undefined>, v.MaxLengthAction<string, 8, undefined>]
                >,
                undefined
              >;
              readonly color: v.OptionalSchema<
                v.SchemaWithPipe<
                  readonly [v.StringSchema<undefined>, v.MaxLengthAction<string, 40, undefined>]
                >,
                undefined
              >;
            },
            undefined
          >,
          undefined
        >,
        v.MaxLengthAction<
          {
            id: string;
            name?: string | undefined;
            initials?: string | undefined;
            color?: string | undefined;
          }[],
          1000,
          undefined
        >,
      ]
    >;
    /** How the page shows the list (the owner's pick); unset: as the list's own layout */
    readonly layout: v.OptionalSchema<v.PicklistSchema<['list', 'board'], undefined>, undefined>;
  },
  undefined
>;
export type ViewLinkContent = v.InferOutput<typeof ContentSchema>;
/** How a link shows its list */
export type ViewLinkLayout = 'list' | 'board';
/** The secret from a link's fragment (`#<secret>`, 43 base64url characters), or null */
export declare function viewLinkSecret(fragment: string): Promise<Uint8Array | null>;
/** A new link's ID, token and secret */
export declare function newViewLink(): Promise<{
  link: string;
  token: string;
  secret: string;
}>;
/** The link as the owner copies it */
export declare const viewLinkUrl: (origin: string, token: string, secret: string) => string;
/** Seals a blob with the link's secret: base64 of nonce ‖ ciphertext. */
export declare function sealViewLink(secret: string, content: ViewLinkContent): Promise<string>;
/**
 * Opens a blob as the server says it's for (`space`, `link`): it must name that list and link
 * both in its AAD and inside, so the server can't hand out another link's blob.
 */
export declare function openViewLink(
  secret: Uint8Array,
  sealed: string,
  {
    space,
    link,
  }: {
    space: string;
    link: string;
  },
): Promise<ViewLinkContent>;
/**
 * Opens a page of the list's records with the link's keys, as local records (for `project`).
 * Records under a key the link doesn't have yet, of another space, that don't open, or of a type
 * that only belongs in a personal space are left out.
 */
export declare function openViewRecords(
  content: ViewLinkContent,
  records: ViewPage['records'],
): Promise<LocalRecord[]>;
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
export declare function viewLinkOf(
  engine: SyncEngine,
  listId: string,
): Promise<ViewLinkFields | null>;
/**
 * Makes a list's link (the owner, online): returns its token and secret for `viewLinkUrl`.
 * `expiresAt`: ISO, or null for never.
 */
export declare function createViewLink(
  s: LinkSharer,
  listId: string,
  expiresAt: string | null,
  layout?: ViewLinkLayout,
): Promise<{
  token: string;
  secret: string;
}>;
/** Changes when a list's link stops working (the owner, online). */
export declare function setViewLinkExpiry(
  s: LinkSharer,
  listId: string,
  expiresAt: string | null,
): Promise<void>;
/**
 * Changes how a list's link shows it, list or board (the owner, online): the blob is sealed
 * again with it, so open pages switch with their next fetch.
 */
export declare function setViewLinkLayout(
  s: LinkSharer,
  listId: string,
  layout: ViewLinkLayout,
): Promise<void>;
/**
 * Turns a list's link off (the owner, online): it's deleted on the server, so it stops working
 * right away, then the list gets a new key version, sent to its members, so the old link's keys
 * read nothing written from now on (and, once re-encrypted, nothing at all).
 */
export declare function turnOffViewLink(s: LinkSharer, listId: string): Promise<void>;
/**
 * After this user handed the list over (nesting.ts makeOwner, which made a new key version before
 * it): the server deletes its link then, so it's noted off here, its token and secret dropped.
 */
export declare function viewLinkHandedOver(engine: SyncEngine, listId: string): Promise<void>;
/**
 * After each sync, on the owner's devices: turns off links that expired (like the owner turning
 * them off), notes links turned off elsewhere, finishes a rotation a turn-off didn't, and seals a
 * link's blob again when what it holds changed (a new key version, someone's name), so the link
 * never stands in the way of a rotation or a re-encryption. Returns how many links it changed.
 */
export declare function maintainViewLinks(s: LinkSharer, now?: number): Promise<number>;
export {};
