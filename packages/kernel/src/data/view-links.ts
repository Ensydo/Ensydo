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

/** Why a link can't be opened: `incomplete` (no or a cut secret), `broken` (doesn't open) */
export class ViewLinkError extends Error {
  constructor(readonly reason: 'incomplete' | 'broken') {
    super(`View link ${reason}`);
    this.name = 'ViewLinkError';
  }
}
