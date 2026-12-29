import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import {
  accountApi,
  agentKeysApi,
  agentsApi,
  apiKeysApi,
  ApiError,
  call,
  createClient,
  loginParams,
  NetworkError,
  WeakLoginParamsError,
  UnauthorizedError,
  type Client,
} from '@ensydo/client';
import {
  ENV_PREFIX,
  agentKeyAuth,
  agentPairingAuth,
  apiKeyAuth,
  bindDevice,
  confirmKeyVersions,
  identityKeys,
  canSeal,
  deriveAllLoginKeys,
  ensureOwners,
  fetchTransport,
  HttpError,
  KeysConflictError,
  NotPasswordAccountError,
  fromBase64,
  openAgentKey,
  openApiKey,
  openPairing,
  newLoginKeys,
  openPasswordKeys,
  PARAMS_BEFORE,
  receiveChangedShares,
  reencryptLists,
  rekeyLists,
  alignSubtaskSections,
  registerIdentity,
  profileKeySettled,
  sealSpaceKey,
  SYNC_PROTOCOL,
  SyncEngine,
  takeNewKeys,
  trustContact,
  unbindDevice,
  unlockFromSession,
  unlockOnDevice,
  unsyncedChanges,
  updateProfile,
  vouched,
  WrongAgentCodeError,
  WrongApiKeyError,
  WrongPassphraseError,
  type AccountApi,
  type AgentLoginResponse,
  type AgentPairingPayload,
  type AgentKeysApi,
  type AgentsApi,
  type ApiKeyLoginResponse,
  type ApiKeysApi,
  type LoginKeys,
  type LoginParams,
  type MembersResponse,
  type SharesSeen,
  type Me,
  type UserInfo,
  type Via,
} from '@ensydo/kernel';
import { SqliteStorage } from './storage';

export class CliError extends Error {}

/**
 * The descriptions and comments last shown to whoever runs the commands, by the task's or
 * comment's ID: in memory only, the latest SEEN_MAX.
 */
export class Seen {
  #texts = new Map<string, string>();

  get(id: string): string | undefined {
    return this.#texts.get(id);
  }

  set(id: string, text: string) {
    this.#texts.delete(id);
    this.#texts.set(id, text);
    if (this.#texts.size > SEEN_MAX) this.#texts.delete(this.#texts.keys().next().value!);
  }
}

export const SEEN_MAX = 500;

export interface CliEnv {
  /** Where the session, the local database and the lock live (~/.config/ensydo) */
  home: string;
  fetch: typeof fetch;
  out(line: string): void;
  err(line: string): void;
  /** The account password: ENSYDO_PASSWORD (ENV_PREFIX) or stdin */
  password(): Promise<string>;
  /** An API key for `login --key -`: ENSYDO_API_KEY (ENV_PREFIX) or stdin, off the command line */
  apiKey?(): Promise<string>;
  /** The code a server with email mails before a sign-up (nLGOWYoo): ENSYDO_CODE or stdin */
  code?(): Promise<string>;
  /** `ensydo mcp`: its changes and comments are marked as coming through an AI app (Via) */
  via?: Via;
  /** `ensydo mcp`: the texts its AI app has read, which its edits are merged over */
  seen?: Seen;
  /** How long a command waits for another one's lock (tests; LOCK_WAIT_MS otherwise) */
  lockWaitMs?: number;
}

/** What `ensydo login` saves; the token is a normal session, listed under Devices in the app. */
interface SessionFile {
  server: string;
  userId: string;
  /** An agent's is its name (it has no email) */
  email: string;
  token: string;
  /** An agent (`login --agent`): its owner, whose invitations it joins without asking */
  agent?: { owner: string; ownerEmail: string | null; name: string };
  /** Logged in with an account API key (`login --key`): its ID */
  apiKey?: string;
}

/**
 * Meta: this device registered its identity keys (PUT /api/identity). Named for what it registered:
 * the identity reset (M51bVT2d) made every CLI register its new `ensyiden` key once, the
 * post-quantum key (oy3ABmLw) its KEM key.
 */
const IDENTITY = 'identityRegistered:kem';
/** The shares as last fetched (core's SharesSeen, JSON): fetched again only when they changed */
const SHARES_SEEN = 'sharesSeen';
const LOCK_WAIT_MS = 60_000;
const TIMEOUT_MS = 30_000;

const sessionPath = (env: CliEnv) => join(env.home, 'session.json');
const dbPath = (env: CliEnv) => join(env.home, 'ensydo.db');

function readSession(env: CliEnv): SessionFile {
  try {
    return JSON.parse(readFileSync(sessionPath(env), 'utf8')) as SessionFile;
  } catch {
    throw new CliError('Not logged in. Run: ensydo login <server> <email>');
  }
}

/** A request that failed because the connection was gone, not because the server is down */
function droppedConnection(err: unknown): boolean {
  const code = (err as { cause?: { code?: string } })?.cause?.code;
  return code === 'EPIPE' || code === 'ECONNRESET' || code === 'UND_ERR_SOCKET';
}

/** The server's API through the typed client, with the session token as a Bearer header. */
export class Api {
  readonly client: Client;
  readonly account: AccountApi;
  readonly agents: AgentsApi;
  readonly apiKeys: ApiKeysApi;
  readonly agentKeys: AgentKeysApi;

  constructor(
    readonly server: string,
    private readonly fetchFn: typeof fetch,
    private token?: string,
  ) {
    this.client = createClient(server, (input, init) => this.send(String(input), init));
    this.account = accountApi(this.client);
    this.agents = agentsApi(this.client);
    this.apiKeys = apiKeysApi(this.client);
    this.agentKeys = agentKeysApi(this.client);
  }

  setToken(token: string) {
    this.token = token;
  }

  /** A plain request to the API (`/api/...`), with the session; the response as it came. */
  request(path: string, init: RequestInit = {}): Promise<Response> {
    return this.send(`${this.server}${path}`, init);
  }

  private async send(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('user-agent', `ensydo-cli (${hostname()})`);
    if (this.token) headers.set('authorization', `Bearer ${this.token}`);
    const attempt = () =>
      this.fetchFn(url, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    try {
      try {
        return await attempt();
      } catch (err) {
        // A kept-alive connection the server closed while we were busy (a long local write
        // blocks the event loop past its 5 s keep-alive): once more on a new one. Safe for a
        // push too: one that did land comes back as conflicts, which merge.
        if (!droppedConnection(err)) throw err;
        return await attempt();
      }
    } catch (err) {
      throw new NetworkError(
        `Can't reach ${this.server}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /** For the sync engine (core's fetch transport). */
  transport() {
    return fetchTransport(`${this.server}/api`, async (url, init) => {
      const res = await this.send(url, init as RequestInit);
      if (res.status === 401) throw new UnauthorizedError();
      return res;
    });
  }

  async me(): Promise<Me> {
    const res = await call(this.client.api.me.$get({ query: {} }));
    if (!res.ok) throw new ApiError(`GET /me: HTTP ${res.status}`);
    return (await res.json()) as Me;
  }

  async findUser(email: string): Promise<UserInfo | null> {
    const res = await call(this.client.api.users.$get({ query: { email } }));
    if (res.status === 404 || res.status === 400) return null;
    if (!res.ok) throw new ApiError(`Looking up ${email}: HTTP ${res.status}`);
    return (await res.json()) as UserInfo;
  }

  shares = () => this.account.getShares();
  /** `SharingApi`'s, for the key changes of core's nesting.ts */
  getShares = () => this.account.getShares();
  acceptShare = (id: string) => this.account.acceptShare(id);
  declineShare = (id: string) => this.account.declineShare(id);

  async members(spaceId: string): Promise<MembersResponse> {
    const res = await call(this.client.api.spaces[':id'].members.$get({ param: { id: spaceId } }));
    if (!res.ok) throw new ApiError(`GET /spaces/${spaceId}/members: HTTP ${res.status}`);
    return (await res.json()) as MembersResponse;
  }

  async shareKey(
    spaceId: string,
    req: { to: string; kind: 'invite' | 'key' | 'profile'; sealed: string; version?: number },
  ): Promise<void> {
    const res = await call(
      this.client.api.spaces[':id'].shares.$post({ param: { id: spaceId }, json: req }),
    );
    if (!res.ok) throw new ApiError(`POST /spaces/${spaceId}/shares: HTTP ${res.status}`);
  }

  async profileSpace(): Promise<string> {
    const res = await call(this.client.api.profile.space.$post());
    if (!res.ok) throw new ApiError(`POST /profile/space: HTTP ${res.status}`);
    return ((await res.json()) as { id: string }).id;
  }

  /** Removes a member or withdraws an invitation; `missingOk` for lists they aren't in. */
  async removeMember(spaceId: string, userId: string, missingOk = false): Promise<void> {
    const res = await call(
      this.client.api.spaces[':id'].members[':user'].$delete({
        param: { id: spaceId, user: userId },
      }),
    );
    if (!res.ok && !(missingOk && res.status === 404))
      throw new ApiError(`DELETE /spaces/${spaceId}/members/${userId}: HTTP ${res.status}`);
  }

  /** Whether the server would let `makeOwner` go through (413: they have no room for the list) */
  async checkOwner(spaceId: string, userId: string): Promise<void> {
    const res = await call(
      this.client.api.spaces[':id'].owner.$get({ param: { id: spaceId }, query: { to: userId } }),
    );
    const status: number = res.status;
    // 404, 405: a server from before the check.
    if (!res.ok && status !== 404 && status !== 405)
      throw new ApiError(`GET /spaces/${spaceId}/owner: HTTP ${status}`, status);
  }

  async makeOwner(spaceId: string, userId: string, version?: number): Promise<void> {
    const res = await call(
      this.client.api.spaces[':id'].owner.$post({
        param: { id: spaceId },
        json: { protocol: SYNC_PROTOCOL, to: userId, version },
      }),
    );
    if (!res.ok)
      throw new ApiError(`POST /spaces/${spaceId}/owner: HTTP ${res.status}`, res.status);
  }

  /** (imoymxh4) The owner makes someone in a list (or invited) an editor or a viewer */
  async setRole(spaceId: string, userId: string, role: 'editor' | 'viewer'): Promise<void> {
    const res = await call(
      this.client.api.spaces[':id'].members[':user'].$put({
        param: { id: spaceId, user: userId },
        json: { role },
      }),
    );
    if (!res.ok) throw new ApiError(`PUT /spaces/${spaceId}/members/${userId}: HTTP ${res.status}`);
  }

  async rekeyed(spaceId: string, seen: string): Promise<void> {
    const res = await call(
      this.client.api.spaces[':id'].rekey.$delete({ param: { id: spaceId }, query: { seen } }),
    );
    const status: number = res.status;
    if (!res.ok && status !== 404)
      throw new ApiError(`DELETE /spaces/${spaceId}/rekey: HTTP ${status}`);
  }

  async oldKeyDone(spaceId: string, seen: number): Promise<void> {
    const res = await call(
      this.client.api.spaces[':id']['old-key'].$delete({
        param: { id: spaceId },
        query: { seen: String(seen) },
      }),
    );
    const status: number = res.status;
    if (!res.ok && status !== 404)
      throw new ApiError(`DELETE /spaces/${spaceId}/old-key: HTTP ${status}`);
  }
}

/**
 * One command at a time per home directory, so parallel agent sessions don't trip over each other.
 * The lock is a directory (mkdir is atomic) holding `pid` (older CLIs read only that) and `owner`:
 * pid, start time and boot ID, so a PID reused by an unrelated process (after a container
 * restart, the home volume keeps the lock) doesn't keep the lock alive.
 */
async function lock(env: CliEnv): Promise<() => void> {
  const dir = join(env.home, 'lock');
  const start = Date.now();
  for (;;) {
    try {
      mkdirSync(dir);
      writeFileSync(join(dir, 'owner'), JSON.stringify(processIdentity(process.pid)));
      writeFileSync(join(dir, 'pid'), String(process.pid));
      clearTakenOver(env.home);
      // Moved away whole, then removed: nobody sees it half removed, without its owner.
      // Also on process.exit (output piped to `head` ends the command early).
      const release = () => {
        process.off('exit', release);
        const gone = `${dir}.done-${process.pid}-${Date.now()}`;
        try {
          renameSync(dir, gone);
        } catch {
          return;
        }
        rmSync(gone, { recursive: true, force: true });
      };
      process.on('exit', release);
      return release;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    const gone = stale(dir);
    if (gone != null) takeOver(dir, gone);
    else {
      if (Date.now() - start >= (env.lockWaitMs ?? LOCK_WAIT_MS))
        throw new CliError(`Another ensydo command holds ${dir}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

/** Seconds a lock may stay without its owner written (between mkdir and the write). */
const UNWRITTEN_GRACE_MS = 5_000;
/** How long a taken-over lock stays around, so a waiter that judged it stale can't steal the next one. */
const TAKEN_OVER_KEEP_MS = 60_000;

/**
 * The lock's inode if its holder is gone; null while it's held, or if it can't tell (the lock
 * was just made or removed).
 */
function stale(dir: string): number | null {
  let st;
  try {
    st = statSync(dir);
  } catch {
    return null;
  }
  if (!holderGone(dir, st.mtimeMs)) return null;
  // Still the lock we read? (Released and made anew meanwhile: its files said nothing.)
  try {
    return statSync(dir).ino === st.ino ? st.ino : null;
  } catch {
    return null;
  }
}

function holderGone(dir: string, madeAt: number): boolean {
  const read = (f: string) => {
    try {
      return readFileSync(join(dir, f), 'utf8');
    } catch {
      return '';
    }
  };
  let owner: Identity | null = null;
  try {
    owner = JSON.parse(read('owner')) as Identity;
  } catch {
    // An older CLI's lock, or not written yet
  }
  if (owner?.pid) {
    const now = processIdentity(owner.pid);
    if (owner.start == null || now.start == null || owner.boot == null) return !alive(owner.pid);
    return now.boot !== owner.boot || now.start !== owner.start;
  }
  const pid = Number(read('pid'));
  if (!pid) return Date.now() - madeAt > UNWRITTEN_GRACE_MS;
  if (!alive(pid)) return true;
  // An older CLI's lock: a process that started after the lock was made isn't its holder.
  const started = startedAt(pid);
  return started != null && started > madeAt + 2_000;
}

/**
 * Moves the stale lock (inode `ino`) out of the way, to a name of its own: rename is atomic, so
 * of two waiters that both found it stale only one moves it. If the other's rename comes after a
 * new lock was made, it fails: its target exists and isn't empty (`taken` goes in first).
 */
function takeOver(dir: string, ino: number): void {
  try {
    writeFileSync(join(dir, 'taken'), '');
    if (statSync(dir).ino !== ino) return;
    renameSync(dir, `${dir}.stale-${ino}`);
  } catch {
    // Moved by another waiter (or removed): the next mkdir decides.
  }
}

function clearTakenOver(home: string): void {
  for (const name of readdirSync(home)) {
    if (!name.startsWith('lock.stale-') && !name.startsWith('lock.done-')) continue;
    const path = join(home, name);
    try {
      if (Date.now() - statSync(path).mtimeMs > TAKEN_OVER_KEEP_MS)
        rmSync(path, { recursive: true, force: true });
    } catch {
      // Another command cleared it
    }
  }
}

interface Identity {
  pid: number;
  /** Start time in clock ticks after boot (/proc/<pid>/stat field 22) */
  start: number | null;
  boot: string | null;
}

function processIdentity(pid: number): Identity {
  return { pid, start: procStart(pid), boot: bootId() };
}

/** Field 22 of /proc/<pid>/stat; null without /proc (not Linux) or without the process. */
function procStart(pid: number): number | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    // After the command name in parentheses, which may hold spaces: fields 3 and on.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const start = Number(fields[19]);
    return Number.isFinite(start) ? start : null;
  } catch {
    return null;
  }
}

function bootId(): string | null {
  try {
    return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  } catch {
    return null;
  }
}

/** When a process started, in ms since the epoch (Linux; USER_HZ is 100). */
function startedAt(pid: number): number | null {
  const ticks = procStart(pid);
  if (ticks == null) return null;
  try {
    const btime = /^btime (\d+)$/m.exec(readFileSync('/proc/stat', 'utf8'))?.[1];
    return btime ? Number(btime) * 1000 + ticks * 10 : null;
  } catch {
    return null;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export interface Opened {
  engine: SyncEngine;
  api: Api;
  session: SessionFile;
  storage: SqliteStorage;
}

/**
 * Runs `fn` with an unlocked, synced engine, then syncs again so its edits reach the server.
 * A command that changed nothing here and asked the server for nothing (ls, show) skips that
 * second sync: the first one just pulled, so it would only ask again (DcrhiTdJ).
 * The master key comes from session-bound unlock: sealed here, its key held by the server.
 * If only that last sync fails, the command still succeeds: its changes are saved here and go
 * with the next sync, and a retry would make them twice (an agent re-running `add`).
 */
export async function withEngine<T>(env: CliEnv, fn: (o: Opened) => Promise<T>): Promise<T> {
  const session = readSession(env);
  const release = await lock(env);
  try {
    return await withSession(env, session, fn);
  } finally {
    release();
  }
}

/**
 * Runs `fn` with the session's API only: no engine, no sync, no lists opened (ensydo feedback,
 * which reads the server's feedback inbox, nothing encrypted).
 */
export async function withApi<T>(
  env: CliEnv,
  fn: (api: Api, session: SessionFile) => Promise<T>,
): Promise<T> {
  const session = readSession(env);
  return fn(new Api(session.server, env.fetch, session.token), session);
}

/** withEngine with the lock held, as `session`. */
async function withSession<T>(
  env: CliEnv,
  session: SessionFile,
  fn: (o: Opened) => Promise<T>,
): Promise<T> {
  const storage = SqliteStorage.open(dbPath(env));
  try {
    let requests = 0;
    const fetch: typeof env.fetch = (input, init) => (requests++, env.fetch(input, init));
    const api = new Api(session.server, fetch, session.token);
    // The device copy of the session's key, kept by the last unlock (DcrhiTdJ: one request less
    // per command). The first sync below still checks the session: revoked, it locks this device.
    const onDevice = await unlockOnDevice(storage, session.userId);
    const mk = onDevice ?? (await unlockFromSession(storage, api.account, session.userId));
    if (!mk) throw new CliError('This device is no longer unlocked. Run: ensydo login');
    const engine = await SyncEngine.create({
      storage,
      transport: api.transport(),
      userId: session.userId,
      masterKey: mk,
      // A command runs for a moment: its activity history goes with its sync.
      historyHoldMs: 0,
      ...(env.via ? { via: env.via } : {}),
      // Paid sync: lists whose owner's plan doesn't sync keep their changes here, said once.
      onPaused: (ids) => {
        if (ids.length && !pausedSaid) {
          pausedSaid = true;
          env.err(
            `${ids.length === 1 ? "A list isn't" : `${ids.length} lists aren't`} syncing: its owner's plan doesn't sync on this server. The changes stay here and sync once it does.`,
          );
        }
      },
      // Lists whose owner is at the server's storage limit: the same, said once.
      onFull: (ids) => {
        if (ids.length && !fullSaid) {
          fullSaid = true;
          env.err(
            `${ids.length === 1 ? "A list isn't" : `${ids.length} lists aren't`} syncing: its owner's account has reached this server's storage limit. The changes stay here and sync once there's room.`,
          );
        }
      },
      // Changes the server refuses by themselves: the same, said once.
      onRefused: (count) => {
        if (count && !refusedSaid) {
          refusedSaid = true;
          env.err(
            `The server doesn't accept ${count === 1 ? 'one change' : `${count} changes`} made here. ${count === 1 ? 'It stays' : 'They stay'} on this device; everything else synced.`,
          );
        }
      },
    });
    let pausedSaid = false;
    let fullSaid = false;
    let refusedSaid = false;
    const opened = { engine, api, session, storage };
    try {
      await sync(opened);
    } catch (err) {
      if (err instanceof UnauthorizedError) await unbindDevice(storage);
      throw err;
    }
    const before = requests;
    const result = await fn(opened);
    if (requests === before && !(await engine.hasChangesToPush())) return result;
    try {
      await sync(opened);
    } catch (err) {
      const why =
        err instanceof UnauthorizedError
          ? 'logged out, run: ensydo login'
          : err instanceof Error
            ? err.message
            : String(err);
      env.err(`ensydo: Saved here, not synced yet (${why}). The next ensydo command sends it.`);
    }
    return result;
  } finally {
    storage.close();
  }
}

/**
 * How many changes here the server doesn't have yet, as the web app's `unsynced` counts them
 * (core `unsyncedChanges`: edits, and deletions waiting to go out).
 */
async function unsynced(env: CliEnv): Promise<number> {
  if (!existsSync(dbPath(env))) return 0;
  const storage = SqliteStorage.open(dbPath(env));
  try {
    return await unsyncedChanges(storage);
  } finally {
    storage.close();
  }
}

/**
 * Before the local data goes (logout, or `switching` to another account or server at a login),
 * with the lock held: changes the server doesn't have yet would go with it for good (an add while
 * the server was down, edits in a list that doesn't sync). One sync to send them, as `session`;
 * if some are still here, a CliError, unless `force`. The web app's LogoutDialog asks the same.
 */
async function keepUnsynced(
  env: CliEnv,
  session: SessionFile,
  force: boolean,
  switching?: { note?: string },
) {
  if (force || !(await unsynced(env))) return;
  let why = '';
  try {
    await withSession(env, session, async () => {});
  } catch (err) {
    why =
      err instanceof UnauthorizedError
        ? 'the session ended'
        : err instanceof Error
          ? err.message
          : String(err);
  }
  const n = await unsynced(env);
  if (!n) return;
  const of = switching ? ` of ${session.email} on ${session.server}` : '';
  throw new CliError(
    `${n} change${n > 1 ? 's' : ''}${of} not synced yet${why ? ` (${why})` : ''}; run ensydo sync, or pass --force to drop ${n > 1 ? 'them' : 'it'}${switching?.note ?? ''}`,
  );
}

/** Syncs, then does what the web app does after a sync: identity, new list keys from owners. */
export async function sync({ engine, api, storage, session }: Opened): Promise<void> {
  try {
    await engine.sync();
  } catch (err) {
    if (err instanceof HttpError && err.code === 'update')
      throw new CliError('This version of the CLI no longer syncs with the server: update it');
    if (err instanceof HttpError) throw new CliError(`Sync failed: HTTP ${err.status}`);
    throw err;
  }
  if (!(await storage.getMeta(IDENTITY))) {
    await registerIdentity(api.account, engine);
    await storage.setMeta(IDENTITY, '1');
  }
  // Lists this device has no owner record for: their owner, noted once (only the
  // owner's new keys are taken); and the new owner of a list whose owner deleted their account.
  await ensureOwners({ engine, api, me: session.userId });
  // After the identity reset: the new keys of the people in shared lists, as they come.
  await takeNewKeys({ engine, api, me: session.userId });
  // New key versions from the owner of a list we're in (after they removed someone), and lists
  // inside shared lists we're in, which come along without asking. Again after each join, for
  // lists inside those.
  // Only when the pull says they changed (most commands: not).
  const saved = await storage.getMeta(SHARES_SEEN);
  let seen = (saved && (JSON.parse(saved) as SharesSeen | null)) || undefined;
  let received;
  do {
    ({ received, seen } = await receiveChangedShares(
      api.account,
      engine,
      { profiles: false, joinFrom: session.agent?.owner },
      seen,
    ));
    if (received?.gotKeys) await engine.sync();
  } while (received?.joined);
  await storage.setMeta(SHARES_SEEN, JSON.stringify(seen ?? null));
  // Lists we own that someone who held their key left (or deleted their account): a new key.
  await rekeyLists({ engine, api, me: session.userId });
  // Subtasks into their parent's section where an old build wrote another one (3sjHeZGe), as
  // the web app does after a sync. It reads every record: twice a day at most.
  const aligned = Number(await storage.getMeta(SUBTASKS_ALIGNED)) || 0;
  if (Date.now() - aligned > ALIGN_EVERY_MS) {
    const n = await alignSubtaskSections(engine);
    await storage.setMeta(SUBTASKS_ALIGNED, String(Date.now()));
    if (n) await engine.sync();
  }
  // Which key version we hold in the lists we're in; in lists we own, what's still under an older
  // one, once everyone holds the newest (YVQr8X52). Pushed now: a command may be the last for a while.
  const sharer = { engine, api, me: session.userId };
  if ((await confirmKeyVersions(sharer)) + (await reencryptLists(sharer))) await engine.sync();
  if (session.agent) await shareAgentProfile({ engine, api, storage });
}

/** Meta: when this device last gave subtasks their parent's section (alignSubtaskSections) */
const SUBTASKS_ALIGNED = 'subtasksAligned';
const ALIGN_EVERY_MS = 12 * 60 * 60 * 1000;

export const PROFILE_SPACE = 'profileSpace';
/**
 * Meta: the shared lists the profile went out for; renamed by the identity reset (M51bVT2d) and by
 * share box v2 (oy3ABmLw: migration 059 deleted the profile shares sealed before).
 */
export const PROFILE_SENT = 'profileSentFor:kem';

/**
 * An agent's name is its profile (it has no email): it goes to everyone in its shared lists, like
 * the web app does for people. Only looked at again when its shared lists or their member counts
 * change, so a command doesn't ask for every list's members.
 */
export async function shareAgentProfile({
  engine,
  api,
  storage,
}: Pick<Opened, 'engine' | 'api' | 'storage'>) {
  const space = await storage.getMeta(PROFILE_SPACE);
  if (!space) return;
  const shared = (await engine.spaces()).filter((s) => s.kind === 'list' && s.members > 1);
  const sentFor = shared
    .map((s) => `${s.id}:${s.members}`)
    .sort()
    .join();
  if ((await storage.getMeta(PROFILE_SENT)) === sentFor) return;
  const me = engine.personalSpace;
  const people = new Map<string, UserInfo>();
  // Only to people one of those lists names with that key (its member record), not to whoever the
  // server says is in it.
  const named = new Map<string, UserInfo>();
  for (const s of shared)
    for (const u of (await api.members(s.id)).members) {
      if (u.id === me) continue;
      people.set(u.id, u);
      // Both keys (share box v2): someone without a post-quantum key yet gets it later.
      if (canSeal(u) && !named.has(u.id) && (await vouched(engine, s.id, u))) named.set(u.id, u);
    }
  const { members, invited } = await api.members(space);
  const has = new Set([...members, ...invited].map((u) => u.id));
  // Someone without a key yet (after the identity reset), or whose member record hasn't come yet,
  // keeps what they have and gets it later.
  let waiting = [...people.values()].some((u) => !named.has(u.id) && !has.has(u.id));
  for (const u of named.values()) {
    if (has.has(u.id)) continue;
    // Not a key that may still lose to one made elsewhere: sent after the next sync.
    if (!(await profileKeySettled(engine, space))) {
      waiting = true;
      break;
    }
    const sealed = await sealSpaceKey(engine, space, u);
    await api.shareKey(space, { to: u.id, kind: 'profile', sealed });
  }
  for (const u of [...members, ...invited])
    if (u.id !== me && !people.has(u.id)) await api.removeMember(space, u.id, true);
  if (!waiting) await storage.setMeta(PROFILE_SENT, sentFor);
}

/**
 * Pairs this machine as an agent with the one-time code its owner made in the app's Settings →
 * Agents (docs/decisions.md). The code's key opens the agent's master key; the server
 * only ever sees the code's `auth`.
 */
export async function loginAgent(
  env: CliEnv,
  server: string,
  code: string,
  force = false,
): Promise<{ name: string; ownerEmail: string | null }> {
  server = server.replace(/\/+$/, '');
  let auth: string;
  try {
    auth = await agentPairingAuth(code);
  } catch {
    throw new CliError("That isn't a pairing code. Copy it again from Settings → External access.");
  }
  const api = new Api(server, env.fetch);
  const res = await call(api.client.api.auth.agent.$post({ json: { auth } }));
  if (res.status === 404)
    throw new CliError(
      'The code expired or was used already. Make a new one in Settings → External access.',
    );
  if (!res.ok) throw new CliError(`Pairing failed: HTTP ${res.status}`);
  const { token, userId, sealed } = (await res.json()) as AgentLoginResponse;
  api.setToken(token);
  const endSession = () => call(api.client.api.auth.logout.$post()).catch(() => {});
  let pairing;
  try {
    pairing = await openPairing(code, userId, sealed);
    // The server refuses another key than the one the owner registered for this agent.
    await api.account.putIdentity(await identityKeys(pairing.key));
  } catch (err) {
    await endSession();
    if (err instanceof WrongAgentCodeError || err instanceof ApiError)
      throw new CliError("The server's answer doesn't fit this code; not paired.");
    throw err;
  }
  const me = await api.me();
  if (me.id !== userId || me.agentOf !== pairing.owner.id) {
    await endSession();
    throw new CliError("The server's answer doesn't fit this code; not paired.");
  }
  await keepAgentSession(env, server, api, token, userId, pairing, endSession, force, {
    note: ' (with a new code: this one is used up)',
  });
  return { name: pairing.name, ownerEmail: pairing.owner.email };
}

/**
 * Logs in as an agent with a key its owner made (Settings → API keys & agents, or `ensydo agent key`):
 * reusable, each machine gets a session of its own (docs/decisions/agent-keys-let-each-session-
 * sign-in-as-the-agent.md). The key opens the same payload a pairing code does.
 */
export async function loginAgentWithKey(
  env: CliEnv,
  server: string,
  agentKey: string,
  force = false,
): Promise<{ name: string; ownerEmail: string | null }> {
  server = server.replace(/\/+$/, '');
  let auth: string;
  try {
    auth = await agentKeyAuth(agentKey);
  } catch {
    throw new CliError("That isn't an agent key. Copy it again from Settings → API keys & agents.");
  }
  const api = new Api(server, env.fetch);
  const res = await call(api.client.api.auth.key.$post({ json: { auth } }));
  if (res.status === 404)
    throw new CliError(
      "The server doesn't know this key (revoked?). Make a new one in Settings → API keys & agents.",
    );
  if (!res.ok) throw new CliError(`Login failed: HTTP ${res.status}`);
  const { token, userId, keyId, sealed } = (await res.json()) as ApiKeyLoginResponse;
  api.setToken(token);
  const endSession = () => call(api.client.api.auth.logout.$post()).catch(() => {});
  let pairing;
  let me: Me;
  try {
    const payload = await openAgentKey(agentKey, userId, keyId, sealed);
    pairing = { ...payload, key: await fromBase64(payload.masterKey) };
    // The server refuses another key than the one the owner registered for this agent.
    await api.account.putIdentity(await identityKeys(pairing.key));
    me = await api.me();
  } catch (err) {
    await endSession();
    if (err instanceof WrongApiKeyError || err instanceof ApiError)
      throw new CliError("The server's answer doesn't fit this key; not logged in.");
    throw err;
  }
  if (me.id !== userId || me.apiKey !== keyId || me.agentOf !== pairing.owner.id) {
    await endSession();
    throw new CliError("The server's answer doesn't fit this key; not logged in.");
  }
  await keepAgentSession(env, server, api, token, userId, pairing, endSession, force, {});
  return { name: pairing.name, ownerEmail: pairing.owner.email };
}

/**
 * After an agent's login (a code or a key): this machine's data for the agent, its owner pinned
 * as a verified contact, its profile, and the session file.
 */
async function keepAgentSession(
  env: CliEnv,
  server: string,
  api: Api,
  token: string,
  userId: string,
  pairing: AgentPairingPayload & { key: Uint8Array },
  endSession: () => Promise<unknown>,
  force: boolean,
  unsynced: { note?: string },
): Promise<void> {
  mkdirSync(env.home, { recursive: true, mode: 0o700 });
  const release = await lock(env);
  try {
    let previous: SessionFile | undefined;
    try {
      previous = readSession(env);
    } catch {
      // first login
    }
    if (previous && (previous.userId !== userId || previous.server !== server)) {
      try {
        await keepUnsynced(env, previous, force, unsynced);
      } catch (err) {
        await endSession();
        throw err;
      }
      for (const f of ['ensydo.db', 'ensydo.db-wal', 'ensydo.db-shm', 'recovery-key'])
        rmSync(join(env.home, f), { force: true });
    }
    const storage = SqliteStorage.open(dbPath(env));
    try {
      await bindDevice(storage, api.account, userId, pairing.key);
      await storage.setMeta(IDENTITY, '1');
      const engine = await SyncEngine.create({
        storage,
        transport: api.transport(),
        userId,
        masterKey: pairing.key,
        historyHoldMs: 0,
      });
      await engine.sync();
      // Its owner's key, as the owner's own device sent it: invitations from it are joined.
      await trustContact(engine, pairing.owner, true);
      const space = await api.profileSpace();
      await storage.setMeta(PROFILE_SPACE, space);
      await storage.setMeta(PROFILE_SENT, '');
      await updateProfile(engine, space, { name: pairing.name });
      await engine.sync();
    } finally {
      storage.close();
    }
    const session: SessionFile = {
      server,
      userId,
      email: pairing.name,
      token,
      agent: { owner: pairing.owner.id, ownerEmail: pairing.owner.email, name: pairing.name },
    };
    writeFileSync(sessionPath(env), JSON.stringify(session, null, 2) + '\n', { mode: 0o600 });
  } finally {
    release();
  }
}

/**
 * Logs in with an account API key (docs/decisions.md): the server hands out a
 * session for the key's person and their master key sealed under the key, which only the key
 * opens. The master key's identity must be the account's registered one, so a server can't slip
 * in its own key.
 */
export async function loginWithKey(
  env: CliEnv,
  server: string,
  apiKey: string,
  force = false,
): Promise<Me> {
  server = server.replace(/\/+$/, '');
  let auth: string;
  try {
    auth = await apiKeyAuth(apiKey);
  } catch {
    throw new CliError("That isn't an API key. Copy it again from Settings → External access.");
  }
  const api = new Api(server, env.fetch);
  const res = await call(api.client.api.auth.key.$post({ json: { auth } }));
  if (res.status === 404)
    throw new CliError(
      "The server doesn't know this key (revoked?). Make a new one in Settings → External access.",
    );
  if (!res.ok) throw new CliError(`Login failed: HTTP ${res.status}`);
  const { token, userId, keyId, sealed } = (await res.json()) as ApiKeyLoginResponse;
  api.setToken(token);
  const endSession = () => call(api.client.api.auth.logout.$post()).catch(() => {});
  let masterKey: Uint8Array;
  let me: Me;
  try {
    masterKey = await openApiKey(apiKey, userId, keyId, sealed);
    // The server refuses another key than the account's.
    await api.account.putIdentity(await identityKeys(masterKey));
    me = await api.me();
  } catch (err) {
    await endSession();
    if (err instanceof WrongApiKeyError || err instanceof ApiError)
      throw new CliError("The server's answer doesn't fit this key; not logged in.");
    throw err;
  }
  if (me.id !== userId || me.apiKey !== keyId) {
    await endSession();
    throw new CliError("The server's answer doesn't fit this key; not logged in.");
  }

  mkdirSync(env.home, { recursive: true, mode: 0o700 });
  const release = await lock(env);
  try {
    let previous: SessionFile | undefined;
    try {
      previous = readSession(env);
    } catch {
      // first login
    }
    if (previous && (previous.userId !== userId || previous.server !== server)) {
      try {
        await keepUnsynced(env, previous, force, {});
      } catch (err) {
        await endSession();
        throw err;
      }
      for (const f of ['ensydo.db', 'ensydo.db-wal', 'ensydo.db-shm', 'recovery-key'])
        rmSync(join(env.home, f), { force: true });
    }
    const storage = SqliteStorage.open(dbPath(env));
    try {
      await bindDevice(storage, api.account, userId, masterKey);
      await storage.setMeta(IDENTITY, '1');
    } finally {
      storage.close();
    }
    const session: SessionFile = {
      server,
      userId,
      email: me.email ?? userId,
      token,
      apiKey: keyId,
    };
    writeFileSync(sessionPath(env), JSON.stringify(session, null, 2) + '\n', { mode: 0o600 });
  } finally {
    release();
  }
  return me;
}

/**
 * Logs in (or signs up) with a password account and unlocks: the password's wrapKey opens the
 * key blob, or wraps a new master key on first use. Binds the master key to the new session.
 */
export async function login(
  env: CliEnv,
  mode: 'login' | 'signup',
  server: string,
  email: string,
  force = false,
): Promise<{ me: Me; recoveryKey: string | null }> {
  server = server.replace(/\/+$/, '');
  const password = await env.password();
  if (!password) throw new CliError(`No password: set ${ENV_PREFIX}PASSWORD or pipe it to stdin`);
  const api = new Api(server, env.fetch);
  // The account's parameters first (an older server: 64 MiB for all). Sign-up takes DEFAULT_KDF,
  // or what this machine can allocate. With todo's labels too (`old`) only when the server says
  // the hash may be theirs: an account with todo's labels until a login moves it. The CLI
  // doesn't move accounts to stronger parameters: the apps do at their next login (VlX9EYBc).
  let params: LoginParams;
  try {
    params = await loginParams(api.client, email);
  } catch (err) {
    if (err instanceof WeakLoginParamsError)
      throw new CliError('The server asks for weaker password hashing than any app uses: refused');
    if (err instanceof ApiError) throw new CliError(`Login failed: ${err.message}`);
    throw err;
  }
  const keys: LoginKeys =
    mode === 'signup' && params !== PARAMS_BEFORE
      ? await newLoginKeys(email, password)
      : await deriveAllLoginKeys(email, password, params);
  // A server with email proves the address first: its code, mailed now (404: no email, no code).
  let code: string | undefined;
  if (mode === 'signup' && env.code) {
    const asked = await call(api.client.api.auth.signup.code.$post({ json: { email } }));
    if (asked.status === 204) {
      env.err(`A code went to ${email}.`);
      code = (await env.code()).trim() || undefined;
      if (!code) throw new CliError(`No code: set ${ENV_PREFIX}CODE or pipe it to stdin`);
    } else if (asked.status !== 404) {
      const failure = (await asked.json().catch(() => ({}))) as { error?: string };
      throw new CliError(`Sign-up failed: ${failure.error ?? `HTTP ${asked.status}`}`);
    }
  }
  const body = { email, password: keys.authKey, app: true };
  const res: { ok: boolean; status: number; json(): Promise<unknown> } =
    mode === 'signup'
      ? await call(
          api.client.api.auth.password.signup.$post({
            json: {
              ...body,
              ...(params === PARAMS_BEFORE ? {} : { kdf: keys.kdf }),
              ...(code ? { code } : {}),
            },
          }),
        )
      : await call(
          api.client.api.auth.password.login.$post({
            json: { ...body, ...(keys.old ? { oldPassword: keys.old.authKey } : {}) },
          }),
        );
  if (!res.ok) {
    const failure = (await res.json().catch(() => ({}))) as { error?: string };
    throw new CliError(
      `${mode === 'signup' ? 'Sign-up' : 'Login'} failed: ${failure.error ?? `HTTP ${res.status}`}`,
    );
  }
  const { token } = (await res.json()) as { token: string };
  api.setToken(token);
  const me = await api.me();

  let opened;
  try {
    opened = await openPasswordKeys(api.account, keys);
  } catch (err) {
    if (err instanceof NotPasswordAccountError)
      throw new CliError(
        'This account unlocks with a separate passphrase; the CLI only supports password accounts',
      );
    if (err instanceof WrongPassphraseError)
      throw new CliError(
        'The password no longer unlocks the data (reset by an admin?). Recover once in the web app.',
      );
    if (err instanceof KeysConflictError)
      throw new CliError('Keys were set up elsewhere meanwhile; run ensydo login again');
    throw err;
  }
  const { masterKey, recoveryKey } = opened;

  mkdirSync(env.home, { recursive: true, mode: 0o700 });
  const release = await lock(env);
  try {
    // Another account's local data and recovery key file go; the same account keeps its cache.
    let previous: SessionFile | undefined;
    try {
      previous = readSession(env);
    } catch {
      // first login
    }
    if (previous && (previous.userId !== me.id || previous.server !== server)) {
      try {
        await keepUnsynced(env, previous, force, {});
      } catch (err) {
        await call(api.client.api.auth.logout.$post()).catch(() => {});
        throw err;
      }
      for (const f of ['ensydo.db', 'ensydo.db-wal', 'ensydo.db-shm', 'recovery-key'])
        rmSync(join(env.home, f), { force: true });
    }
    const storage = SqliteStorage.open(dbPath(env));
    try {
      await bindDevice(storage, api.account, me.id, masterKey);
      await storage.setMeta(IDENTITY, '');
    } finally {
      storage.close();
    }
    const session: SessionFile = { server, userId: me.id, email: me.email ?? email, token };
    writeFileSync(sessionPath(env), JSON.stringify(session, null, 2) + '\n', { mode: 0o600 });
    if (recoveryKey)
      writeFileSync(join(env.home, 'recovery-key'), recoveryKey + '\n', { mode: 0o600 });
  } finally {
    release();
  }
  return { me, recoveryKey };
}

/**
 * Ends the session on the server and deletes the local data, the recovery key too; not while
 * changes made here haven't reached the server, unless `force` (keepUnsynced).
 * Returns whether there was a recovery key.
 */
export async function logout(env: CliEnv, force = false): Promise<boolean> {
  const session = readSession(env);
  const release = await lock(env);
  try {
    await keepUnsynced(env, session, force);
    const api = new Api(session.server, env.fetch, session.token);
    await call(api.client.api.auth.logout.$post()).catch(() => {});
    const recoveryKey = existsSync(join(env.home, 'recovery-key'));
    for (const f of ['session.json', 'ensydo.db', 'ensydo.db-wal', 'ensydo.db-shm', 'recovery-key'])
      rmSync(join(env.home, f), { force: true });
    return recoveryKey;
  } finally {
    release();
  }
}
