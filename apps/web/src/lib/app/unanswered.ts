/**
 * A request the server hasn't answered yet, which may be given up (`cut`). Whichever comes first
 * counts, the answer's beginning or the cut: the request ends with the one or the other, never both.
 */
export class Unanswered {
  readonly #abort = new AbortController();
  #decided = false;

  /** `limit` ends the request too, its answer's body included. */
  constructor(limit: AbortSignal) {
    // (Not AbortSignal.any: the oldest browsers we support don't have it.)
    limit.addEventListener('abort', () => this.#abort.abort(limit.reason), { once: true });
  }

  /** For the request's fetch */
  get signal(): AbortSignal {
    return this.#abort.signal;
  }

  /** Its answer began, or it ended without one: no longer to be cut. */
  over() {
    this.#decided = true;
  }

  /** Ends the request, so it fails as if offline; nothing once its answer began. */
  cut() {
    if (this.#decided) return;
    this.#decided = true;
    this.#abort.abort(new DOMException('Given up: back online without an answer', 'AbortError'));
  }
}

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * One sync's requests, which knows the pull that's out without an answer: one a lost network left
 * hanging may be given up. Only pulls: whether a push got to the server can't be told.
 */
export class Pulls {
  #out: Unanswered | null = null;

  constructor(
    private readonly send: Fetch,
    private readonly limitMs: number,
  ) {}

  get unanswered(): Unanswered | null {
    return this.#out;
  }

  /** `send`, with the time limit and the way to give it up for a pull */
  readonly fetch: Fetch = async (input, init) => {
    if (!String(input).endsWith('/sync/pull')) return this.send(input, init);
    const request = new Unanswered(AbortSignal.timeout(this.limitMs));
    this.#out = request;
    try {
      return await this.send(input, { ...init, signal: request.signal });
    } finally {
      request.over();
      if (this.#out === request) this.#out = null;
    }
  };
}
