/** Why the model's worker failed (embed.worker.ts), as its answer's `code` */
export class Failure extends Error {
  constructor(
    message: string,
    readonly code: 'missing' | 'hash' | 'network' | 'space',
  ) {
    super(message);
  }
}

/**
 * A file of the model (wDz2u6d2), its body as it downloads. A server with a model bucket answers with a redirect to a
 * signed link (server routes/models.ts); when that fails (the bucket's host blocked, no CORS, the
 * file missing) the same address with `?via=server` streams it through the server instead.
 * Places that serve the files themselves ignore the query, so they're just asked twice. A
 * refusal for too many downloads (429) isn't asked again: that would count once more.
 */
export async function fetchFile(
  url: string,
  get: typeof fetch = fetch,
): Promise<ReadableStream<Uint8Array>> {
  const once = (u: string) =>
    get(u, { credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(() => null);
  let res = await once(url);
  if (res?.status === 429) throw new Failure("The model's server said 429", 'network');
  if (!res?.ok || !res.body) {
    await res?.body?.cancel().catch(() => {});
    const via = new URL(url);
    via.searchParams.set('via', 'server');
    res = await once(via.href);
  }
  if (!res) throw new Failure('The model could not be downloaded', 'network');
  if (!res.ok || !res.body) throw new Failure(`The model's server said ${res.status}`, 'network');
  return res.body;
}
