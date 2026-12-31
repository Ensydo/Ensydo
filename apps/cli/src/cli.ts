import { ApiError, NetworkError, ReauthRequiredError, UnauthorizedError } from '@ensydo/client';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { helpText } from './commands';
import {
  ENV_PREFIX,
  shortId as base62,
  acceptShareRequest,
  activityPrefs,
  addAgent,
  addAgentKey,
  addApiKey,
  AGENT_KEY_PREFIX,
  apiKeys,
  connectAgent,
  deriveIdentity,
  deriveKemIdentity,
  getAgent,
  addAttachment,
  project as projectView,
  recentActivity,
  settingsRecordId,
  HttpError,
  readAttachment,
  checkKey,
  addDays,
  changeItem,
  defaultReminder,
  withDefaultReminder,
  cleanTagName,
  completeItem,
  inviteToList,
  setRole,
  localDate,
  monthEnd,
  parseWhenText,
  withLast,
  moveTree,
  nestList,
  PRIORITY_NAMES,
  makeOwner,
  removeFromList,
  stillInLists,
  createArea,
  ensurePersonalArea,
  SHARED_WITH_YOU,
  trashTree,
  type Sharer,
  createItem,
  createComment,
  editComment,
  createList,
  createSection,
  declineShareRequest,
  deleteSection,
  updateSection,
  fingerprint,
  joinList,
  openSpaceKey,
  orderBetween,
  peekKey,
  coldCutoff,
  LINK_CODE_LENGTH,
  readHot,
  searchTasks,
  tagKey,
  trustContact,
  typeByName,
  updateItem,
  withTag,
  type Due,
  type ItemValues,
  type Repeat,
  type SyncEngine,
  type UserInfo,
  type IncomingShare,
  type ShareRequest,
} from '@ensydo/kernel';
import {
  CliError,
  login,
  loginAgent,
  loginAgentWithKey,
  loginWithKey,
  logout,
  sync,
  withApi,
  withEngine,
  type CliEnv,
  type Opened,
} from './session';
import type { FeedbackAdminThread, FeedbackInboxItem } from '@ensydo/kernel/protocol';
import {
  areaName,
  areasShown,
  arrange,
  assigneeOf,
  findArea,
  findList,
  findListOrArea,
  shownLists,
  findTask,
  formatList,
  formatTask,
  project,
  shortId,
  idMatches,
  oneLine,
  quoted,
  safe,
  taskJson,
  taskUrl,
  type List,
  type Task,
  type View,
} from './view';

export { CliError, type CliEnv } from './session';

/** What `done`, `cancel`, `reopen` and `rm` say they did */
const DID = { done: 'Done', cancel: "Won't do", reopen: 'Reopened', rm: 'Trashed' };

export const options = {
  json: { type: 'boolean' },
  done: { type: 'boolean' },
  wontdo: { type: 'boolean' },
  series: { type: 'boolean' },
  all: { type: 'boolean' },
  tag: { type: 'string', multiple: true },
  'add-tag': { type: 'string', multiple: true },
  'remove-tag': { type: 'string', multiple: true },
  assign: { type: 'string' },
  assignee: { type: 'string' },
  mine: { type: 'boolean' },
  section: { type: 'string' },
  agent: { type: 'string' },
  key: { type: 'string' },
  list: { type: 'string' },
  area: { type: 'string' },
  parent: { type: 'string' },
  body: { type: 'string' },
  append: { type: 'string' },
  edit: { type: 'string' },
  attach: { type: 'string', multiple: true },
  title: { type: 'string' },
  priority: { type: 'string' },
  start: { type: 'string' },
  /** --start's old name, still taken */
  due: { type: 'string' },
  remind: { type: 'string' },
  deadline: { type: 'string' },
  'deadline-remind': { type: 'string' },
  repeat: { type: 'string' },
  fingerprint: { type: 'string' },
  watch: { type: 'boolean' },
  before: { type: 'string' },
  out: { type: 'string' },
  force: { type: 'boolean' },
  top: { type: 'boolean' },
  bottom: { type: 'boolean' },
  note: { type: 'boolean' },
  since: { type: 'string' },
  search: { type: 'string' },
  /** edit --list: into a shared list, through ensydo mcp (an AI app) */
  shared: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const;

type Flags = ReturnType<
  typeof parseArgs<{ options: typeof options; allowPositionals: true }>
>['values'];

/**
 * `--agent <code>` as `--agent=<code>`: a pairing code is base64url, so 1 in 64 starts with `-`,
 * which parseArgs takes for an option and refuses.
 */
function joinAgentCode(argv: string[]): string[] {
  const args: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    args.push(arg === '--agent' && i + 1 < argv.length ? `--agent=${argv[++i]}` : arg);
  }
  return args;
}

/** Runs one command; returns the exit code. */
export async function run(argv: string[], cliEnv: CliEnv): Promise<number> {
  // Whatever a line holds, nothing in it steers the terminal (view.ts's safe): fields are
  // cleaned where they're printed, this catches what's left (an error from the server).
  const env: CliEnv = {
    ...cliEnv,
    out: (line) => cliEnv.out(safe(line)),
    err: (line) => cliEnv.err(safe(line)),
  };
  try {
    let parsed;
    try {
      parsed = parseArgs({ args: joinAgentCode(argv), options, allowPositionals: true });
    } catch (err) {
      throw new CliError(err instanceof Error ? err.message : String(err));
    }
    const [command, ...args] = parsed.positionals;
    if (!command || parsed.values.help || command === 'help') {
      env.out(helpText());
      return command || parsed.values.help ? 0 : 1;
    }
    await dispatch(command, args, parsed.values, env);
    return 0;
  } catch (err) {
    if (err instanceof UnauthorizedError)
      env.err('ensydo: Logged out (session expired or revoked). Run: ensydo login');
    else if (err instanceof CliError || err instanceof NetworkError || err instanceof ApiError)
      env.err(`ensydo: ${err.message}`);
    else {
      // Anything else (SQLite, crypto, a bug): one line, the stack only when asked for.
      env.err(`ensydo: ${err instanceof Error ? err.message : String(err)}`);
      if (process.env[`${ENV_PREFIX}DEBUG`] && err instanceof Error && err.stack)
        env.err(err.stack);
    }
    return 1;
  }
}

function need(args: string[], n: number, usage: string): void {
  if (args.length < n) throw new CliError(`usage: ensydo ${usage}`);
}

/**
 * --json: the text as it is. JSON.stringify escapes C0 controls but not DEL and C1, which some
 * terminals act on: those as \u escapes too, so the values parse back the same.
 */
const json = (x: unknown) =>
  JSON.stringify(x, null, 2).replace(
    /[\x7f-\x9f]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );

/** What a feedback request's refusal means here */
async function feedbackFailed(res: Response, what: string): Promise<never> {
  if (res.status === 401) throw new UnauthorizedError();
  if (res.status === 403)
    throw new CliError(
      "Not allowed: feedback is for this server's admins and the agents they allow (Settings › API keys & agents › May read feedback and write drafts). API keys never get it.",
    );
  if (res.status === 404)
    throw new CliError(`${what}: not found (or this server takes no feedback)`);
  throw new ApiError(`${what}: HTTP ${res.status}`);
}

/**
 * `ensydo feedback`: the in-app feedback's inbox on servers that take it (routes/feedback.ts).
 * Reads and drafts; there's no send (agents only draft).
 */
async function feedback(args: string[], flags: Flags, env: CliEnv, out: (x: unknown) => void) {
  const [action = 'ls', ...rest] = args;
  await withApi(env, async (api) => {
    const inbox = async () => {
      const res = await api.request('/api/feedback/admin');
      if (!res.ok) await feedbackFailed(res, 'feedback');
      return ((await res.json()) as { items: FeedbackInboxItem[] }).items;
    };
    const find = async (query: string | undefined) => {
      if (!query) throw new CliError(`usage: ensydo feedback ${action} <id>`);
      const found = (await inbox()).filter((i) => idMatches(i.id, query));
      if (found.length !== 1)
        throw new CliError(
          found.length ? `"${query}" is more than one thread` : `No thread "${query}"`,
        );
      return found[0]!;
    };
    switch (action) {
      case 'ls': {
        const items = (await inbox()).filter(
          (i) => flags.all || i.status === 'new' || i.status === 'waiting',
        );
        if (flags.json) return out(items);
        if (!items.length) return out(flags.all ? 'No feedback.' : 'Nothing waits for us.');
        for (const i of items) {
          const status = i.status === 'fixed' ? `fixed in ${i.fixedIn}` : i.status;
          const when = i.lastMessageAt.slice(0, 16).replace('T', ' ');
          out(
            `${base62(i.id)}  ${status}${i.draft ? ' (draft)' : ''}  ${i.locale} ${i.mode}  ${when}  ${i.preview.replace(/\s+/g, ' ').slice(0, 80)}`,
          );
        }
        return;
      }
      case 'show': {
        const item = await find(rest[0]);
        const res = await api.request(`/api/feedback/admin/${item.id}`);
        if (!res.ok) await feedbackFailed(res, 'feedback');
        const t = (await res.json()) as FeedbackAdminThread;
        if (flags.json) return out({ ...t, code: base62(t.id) });
        out(`${base62(t.id)}  ${t.status === 'fixed' ? `fixed in ${t.fixedIn}` : t.status}`);
        out(`language: ${t.locale}, ${t.mode}`);
        out(
          `email:    ${t.email ? `${oneLine(t.email.address)} (${t.email.account ? 'account' : 'typed in'})` : 'none: replies only reach the app'}`,
        );
        if (t.device) {
          out(
            `app:      ${oneLine([t.device.version, t.device.platform, t.device.device].filter(Boolean).join(', '))}`,
          );
          out(`language: ${oneLine(t.device.language)}`);
          for (const e of t.device.errors) out(`error:    ${oneLine(e)}`);
        }
        for (const msg of t.messages) {
          out('');
          out(
            `--- ${msg.team ? 'Ensydo team' : 'Sender'}, ${msg.at.slice(0, 16).replace('T', ' ')}${msg.screenshot ? ' (screenshot, in the app)' : ''}`,
          );
          if (msg.error) out(`[error attached: ${oneLine(msg.error)}]`);
          out(quoted(msg.text));
        }
        if (t.draft) {
          out('');
          out(`--- Draft, not sent (${t.draft.at.slice(0, 16).replace('T', ' ')})`);
          out(quoted(t.draft.text));
        }
        return;
      }
      case 'draft': {
        const [query, ...words] = rest;
        const text = (flags.body ?? words.join(' ')).trim();
        if (!query || !text) throw new CliError('usage: ensydo feedback draft <id> <text>');
        const item = await find(query);
        const res = await api.request(`/api/feedback/admin/${item.id}/draft`, {
          method: 'PUT',
          body: JSON.stringify({ text }),
          headers: { 'content-type': 'application/json' },
        });
        if (!res.ok) await feedbackFailed(res, 'draft');
        return out(`Draft saved on ${base62(item.id)}. An admin sends it from the app.`);
      }
      default:
        throw new CliError('usage: ensydo feedback ls|show|draft');
    }
  });
}

async function dispatch(command: string, args: string[], flags: Flags, env: CliEnv) {
  const out = (x: unknown) => env.out(typeof x === 'string' ? x : json(x));
  switch (command) {
    case 'login':
    case 'signup': {
      if (command === 'login' && flags.agent !== undefined) {
        need(args, 1, 'login <server> --agent <code>');
        const { name, ownerEmail } = await loginAgent(env, args[0]!, flags.agent, flags.force);
        await withEngine(env, async (o) => {
          out(
            `Paired as ${name}, an agent of ${ownerEmail ?? 'its owner'}, on ${o.session.server}.`,
          );
          out(`Key fingerprint: ${await fingerprint(await o.engine.shareIdentity())}`);
          const lists = (await load(o)).lists;
          out(
            lists.length
              ? `Lists: ${lists.map((l) => oneLine(l.name)).join(', ')}`
              : 'No lists yet: its owner adds it to lists in the app.',
          );
        });
        return;
      }
      if (command === 'login' && flags.key !== undefined) {
        need(args, 1, 'login <server> --key <key>');
        // `--key -`: from ENSYDO_API_KEY or stdin, so the key stays out of ps and shell history.
        const key = flags.key === '-' ? (await env.apiKey?.())?.trim() : flags.key;
        if (!key) throw new CliError(`No API key: set ${ENV_PREFIX}API_KEY or pipe it to stdin`);
        if (key.startsWith(AGENT_KEY_PREFIX)) {
          const { name, ownerEmail } = await loginAgentWithKey(env, args[0]!, key, flags.force);
          await withEngine(env, async (o) => {
            out(
              `Logged in as ${name}, an agent of ${ownerEmail ?? 'its owner'}, on ${o.session.server}.`,
            );
            out(`Key fingerprint: ${await fingerprint(await o.engine.shareIdentity())}`);
          });
          return;
        }
        const me = await loginWithKey(env, args[0]!, key, flags.force);
        await withEngine(env, async (o) => {
          out(`Logged in as ${me.email ?? me.id} with an API key, on ${o.session.server}.`);
          out(`Key fingerprint: ${await fingerprint(await o.engine.shareIdentity())}`);
        });
        return;
      }
      need(args, 2, `${command} <server> <email>`);
      const { me, recoveryKey } = await login(env, command, args[0]!, args[1]!, flags.force);
      await withEngine(env, async (o) => {
        await inbox(o.engine);
        out(`Logged in as ${me.email} on ${o.session.server}.`);
        out(`Key fingerprint: ${await fingerprint(await o.engine.shareIdentity())}`);
      });
      if (recoveryKey) {
        out(`New account set up. Recovery key (also saved in ${env.home}/recovery-key):`);
        out(`  ${recoveryKey}`);
      }
      return;
    }
    case 'logout':
      out(
        (await logout(env, flags.force))
          ? 'Logged out; local data and the recovery key file deleted.'
          : 'Logged out; local data deleted.',
      );
      return;
    case 'whoami':
      return withEngine(env, async (o) => {
        const agent = o.session.agent;
        out(
          agent
            ? `${agent.name} (an agent of ${agent.ownerEmail ?? agent.owner}) on ${o.session.server}`
            : `${o.session.email} on ${o.session.server}${o.session.apiKey ? ' (API key)' : ''}`,
        );
        out(`user ID:     ${o.session.userId}`);
        out(`fingerprint: ${await fingerprint(await o.engine.shareIdentity())}`);
      });
    case 'agents':
      return withEngine(env, async (o) => {
        const agents = await agentList(o);
        if (flags.json) return out(agents);
        if (!agents.length) out('No agents yet: ensydo agent add <name>');
        for (const a of agents) {
          const seen = a.sessions[0]?.lastSeenAt.slice(0, 16).replace('T', ' ');
          out(`${shortId(a.id)}  ${a.name}  ${seen ? `last seen ${seen}` : 'not paired'}`);
        }
      });
    case 'agent': {
      const [action, ...rest] = args;
      // `agent key <agent> [name]`: the agent is one argument (quoted if it has spaces).
      const name = (action === 'key' ? (rest[0] ?? '') : rest.join(' ')).trim();
      if ((action !== 'add' && action !== 'connect' && action !== 'key') || !name)
        throw new CliError('usage: ensydo agent add|connect <name> | key <agent> [key name]');
      return withEngine(env, async (o) => {
        if (o.session.agent) throw new CliError("Agents don't have agents.");
        const find = async () => {
          const found = (await agentList(o)).filter(
            (a) => a.name.toLowerCase() === name.toLowerCase() || idMatches(a.id, name),
          );
          if (found.length !== 1)
            throw new CliError(
              found.length ? `"${name}" is more than one agent` : `No agent "${name}"`,
            );
          return found[0]!.id;
        };
        const owner = { id: o.session.userId, email: o.session.email };
        if (action === 'key') {
          const id = await find();
          const { agentKey } = await freshSignIn(o, () =>
            addAgentKey(o.engine, o.api.agentKeys, id, owner, rest.slice(1).join(' ')),
          );
          if (flags.json) return out({ id: base62(id), key: agentKey });
          for (const line of newAgentKeyLines(o.session.server, agentKey)) out(line);
          return;
        }
        const id =
          action === 'add'
            ? await freshSignIn(o, () => addAgent(o.engine, o.api.agents, name))
            : await find();
        const { code, expiresAt } = await freshSignIn(o, () =>
          connectAgent(o.engine, o.api.agents, id, owner),
        );
        if (flags.json) return out({ id: base62(id), code, expiresAt });
        out(`On the agent's machine, within 10 minutes (once):`);
        out(`  ensydo login ${o.session.server} --agent ${code}`);
      });
    }
    case 'feedback':
      return feedback(args, flags, env, out);
    case 'keys':
      return withEngine(env, async (o) => {
        const keys = await apiKeys(o.engine, o.api.apiKeys);
        if (flags.json) return out(keys);
        if (!keys.length) out('No API keys yet: ensydo key add <name>');
        for (const k of keys) {
          const used = k.lastUsedAt?.slice(0, 16).replace('T', ' ');
          out(
            `${shortId(k.id)}  ${k.name ?? '(unknown name)'}  ${used ? `last used ${used}` : 'never used'}`,
          );
        }
      });
    case 'key': {
      const [action, ...rest] = args;
      const name = rest.join(' ').trim();
      if ((action !== 'add' && action !== 'revoke') || !name)
        throw new CliError('usage: ensydo key add|revoke <name>');
      return withEngine(env, async (o) => {
        if (o.session.agent) throw new CliError("Agents don't have API keys.");
        if (action === 'add') {
          const { id, apiKey } = await freshSignIn(o, () =>
            addApiKey(o.engine, o.api.apiKeys, name),
          );
          if (flags.json) return out({ id: base62(id), key: apiKey });
          for (const line of newApiKeyLines(o.session.server, apiKey)) out(line);
          return;
        }
        const found = (await apiKeys(o.engine, o.api.apiKeys)).filter(
          (k) => k.name?.toLowerCase() === name.toLowerCase() || idMatches(k.id, name),
        );
        if (found.length !== 1)
          throw new CliError(
            found.length ? `"${name}" is more than one key` : `No API key "${name}"`,
          );
        await o.api.apiKeys.revoke(found[0]!.id);
        out(`Revoked ${found[0]!.name ?? shortId(found[0]!.id)}.`);
      });
    }
    case 'sync':
      return withEngine(env, async () => out('Synced.'));
    case 'lists':
      return withEngine(env, async (o) => {
        const view = await load(o);
        const scope = flags.area !== undefined ? findArea(view, flags.area) : null;
        const byId = new Map(view.lists.map((l) => [l.id, l]));
        const inbox = scope ? undefined : view.lists.find((l) => l.inbox);
        const groups = scope ? [scope] : view.areas;
        /** An area itself (not a group of the app's own, nor a list from before areas) */
        const areaOf = (g: (typeof groups)[number]) =>
          g.area?.kind === 'area' ? byId.get(g.area.id) : undefined;
        if (flags.json)
          return out([
            ...(inbox ? [inbox] : []),
            ...groups.flatMap((g) => [
              ...(areaOf(g) ? [areaOf(g)!] : []),
              ...g.lists.map((x) => byId.get(x.list.id)!),
            ]),
          ]);
        const shared = (l: List) =>
          l.members > 1
            ? `  shared (${l.members}), ${l.role === 'viewer' ? 'watching' : l.role}`
            : '';
        const row = (l: List, indent: string) => {
          const open = view.tasks.filter((t) => t.listId === l.id && !t.completedAt).length;
          out(`${indent}${shortId(l.id)}  ${oneLine(l.name)}  ${open} open${shared(l)}`);
        };
        if (inbox) row(inbox, '');
        // Headings as in the app's sidebar: once there's more than one place for lists.
        const headings = !!scope || areasShown(view);
        for (const g of groups) {
          const area = areaOf(g);
          if (headings)
            out(
              area
                ? `${shortId(area.id)}  ${oneLine(area.name)}  (area)${shared(area)}`
                : oneLine(areaName(g)),
            );
          for (const x of g.lists) row(byId.get(x.list.id)!, headings ? '  ' : '');
          if (headings && !g.lists.length) out('  (no lists)');
        }
        await hintInvites(o, env);
      });
    case 'list': {
      const usage = 'list add <name> [--area <area>]';
      if (args[0] !== 'add') throw new CliError(`usage: ensydo ${usage}`);
      need(args, 2, usage);
      if (flags.parent !== undefined)
        throw new CliError("Lists don't go inside lists: put it in an area with --area <area>");
      return withEngine(env, async (o) => {
        if (o.session.agent)
          throw new CliError("Agents don't make lists; its owner adds it to lists in the app.");
        const view = await load(o);
        const area = flags.area !== undefined ? findArea(view, flags.area) : null;
        if (area?.key === SHARED_WITH_YOU)
          throw new CliError(
            '"Shared with you" holds lists others shared with you alone: put yours in an area of yours',
          );
        if (area?.legacy)
          throw new CliError(
            `${oneLine(areaName(area))} isn't an area yet (a list with lists inside, from before areas): open the app once, it turns it into one`,
          );
        const into = area?.area ? byIdOf(view, area.area.id) : null;
        if (into?.role === 'viewer')
          throw new CliError(`You can only see ${oneLine(into.name)}: no new lists in it`);
        const last = view.lists.at(-1)?.order ?? null;
        const name = args.slice(1).join(' ');
        const id = await createList(o.engine, { name, order: orderBetween(last, null) });
        if (into)
          await nestList(
            sharer(o),
            view.coreLists,
            { id, name, parent: null, sharedParent: null },
            into.id,
          );
        out(
          flags.json
            ? { id: base62(id) }
            : `Created list ${shortId(id)}${area ? ` in ${oneLine(areaName(area))}` : ''}${into && into.members > 1 ? ', shared with its members' : ''}.`,
        );
      });
    }
    case 'area': {
      const usage = 'area add <name>';
      if (args[0] !== 'add') throw new CliError(`usage: ensydo ${usage}`);
      need(args, 2, usage);
      return withEngine(env, async (o) => {
        if (o.session.agent)
          throw new CliError("Agents don't make areas; its owner adds it to lists in the app.");
        // "Personal" first, if the user has no area yet, as the app does: the new one doesn't
        // take the lists that have none.
        const personal = await ensurePersonalArea(
          o.engine,
          cliLocale() === 'de' ? 'Persönlich' : 'Personal',
        );
        const view = await load(o);
        const orders = view.lists.filter((l) => l.kind === 'area').map((l) => l.order);
        const last = [...orders, personal?.order ?? ''].sort().at(-1) || null;
        const id = await createArea(o.engine, {
          name: args.slice(1).join(' '),
          order: orderBetween(last, null),
        });
        out(flags.json ? { id: base62(id) } : `Created area ${shortId(id)}.`);
      });
    }
    case 'section':
      return withEngine(env, async (o) => section(o, args, flags, out));
    case 'ls':
      return withEngine(env, async (o) => {
        // Completed ones asked for: all of them, the long-done (cold) ones too.
        const view = await load(o, { cold: !!(flags.done || flags.wontdo || flags.all) });
        const lists = args[0]
          ? [findList(view, args.join(' '), flags.area)]
          : flags.area !== undefined
            ? findArea(view, flags.area).lists.map((x) => byIdOf(view, x.list.id)!)
            : shownLists(view);
        // Found the way the app finds them (core's search: accents, ß, umlauts, a typo).
        const found = flags.search?.trim()
          ? new Set(searchTasks(view.tasks, flags.search).tasks)
          : null;
        const pick = (l: List) =>
          view.tasks.filter((t) => {
            if (t.listId !== l.id) return false;
            if (!flags.all && !!t.completedAt !== !!(flags.done || flags.wontdo)) return false;
            if (flags.wontdo && !t.cancelled) return false;
            if (
              flags.tag &&
              !flags.tag.every((x) =>
                t.tags.some((y) => y.toLowerCase() === x.replace(/^#/, '').toLowerCase()),
              )
            )
              return false;
            // Only members of its list count (a task moved out of a shared one may still name someone).
            const assignee = assigneeOf(view, t);
            if (flags.mine && assignee?.id !== o.session.userId) return false;
            if (flags.assignee) {
              const who = flags.assignee.toLowerCase();
              const email = assignee?.email?.toLowerCase();
              if (who === 'me' ? assignee?.id !== o.session.userId : email !== who) return false;
            }
            if (flags.section) {
              const s = view.sections.find((x) => x.id === t.section);
              if (s?.name.toLowerCase() !== flags.section.toLowerCase()) return false;
            }
            if (found && !found.has(t)) return false;
            return true;
          });
        if (flags.json)
          return out(
            lists.flatMap((l) => arrange(view, l, pick(l)).map((r) => taskJson(view, r.task))),
          );
        for (const l of lists) {
          const tasks = pick(l);
          // Without a list, skip lists with nothing to show.
          if (!args[0] && tasks.length === 0) continue;
          for (const x of formatList(view, l, tasks)) out(x);
        }
        await hintInvites(o, env);
      });
    case 'activity':
      return withEngine(env, async (o) => {
        const view = await load(o);
        const records = await o.engine.storage.all();
        const spaces = await o.engine.spaces();
        const settings = (await o.engine.personalRecord(await settingsRecordId(o.engine)))?.payload;
        const events = recentActivity(
          records,
          projectView(records, { spaces: () => spaces }),
          o.session.userId,
          activityPrefs(settings?.type === 'settings' ? settings.fields : undefined),
          sinceOf(flags.since),
        );
        const who = (listId: string, id: string | null) =>
          (id && view.members.get(listId)?.find((u) => u.id === id)?.email) ?? id ?? 'Someone';
        const rows = events.map((e) => {
          const t = view.tasks.find((x) => x.id === e.itemId);
          return {
            kind: e.kind,
            at: new Date(e.at).toISOString(),
            by: who(e.listId, e.by),
            task: shortId(e.itemId),
            title: t?.title ?? '',
            url: t ? taskUrl(view, t) : null,
            ...(e.commentId
              ? { comment: t?.comments.find((c) => c.id === e.commentId)?.body ?? '' }
              : {}),
          };
        });
        if (flags.json) return out(rows);
        if (!rows.length) return out('Nothing new.');
        const verb = {
          assigned: 'assigned you',
          comment: 'commented on',
          completed: 'completed',
          added: 'added',
        };
        for (const r of rows) {
          out(
            `${r.at.slice(0, 16).replace('T', ' ')}  ${oneLine(r.by)} ${verb[r.kind]} "${oneLine(r.title)}"  ${r.url ?? r.task}`,
          );
          const line = r.comment?.split('\n').find((l) => l.trim());
          if (line) out(`    ${oneLine(line.slice(0, 160))}`);
        }
      });
    case 'show':
      need(args, 1, 'show <id>');
      return withEngine(env, async (o) => {
        const view = await load(o);
        const t = await find(o, view, args[0]!);
        for (const c of t.comments) if (c.author === o.session.userId) env.seen?.set(c.id, c.body);
        env.seen?.set(t.id, t.body);
        if (flags.json) return out(taskJson(view, t, env.via === 'mcp'));
        // For an AI app, what others wrote between marks it can't fake (view.ts).
        const mark = env.via === 'mcp' ? randomBytes(6).toString('hex') : undefined;
        for (const x of formatTask(view, t, mark)) out(x);
      });
    case 'comment':
      need(args, 2, 'comment <id> <md>');
      return withEngine(env, async (o) => {
        const view = await load(o);
        const t = await find(o, view, args[0]!);
        if (flags.edit) {
          if (flags.attach) throw new CliError("--attach doesn't go with --edit");
          const c = t.comments.find((x) => base62(x.id) === flags.edit || x.id === flags.edit);
          if (!c) throw new CliError(`No comment "${flags.edit}" on "${oneLine(t.title)}"`);
          if (c.author !== o.session.userId) throw new CliError('Only its author edits a comment');
          const body = args.slice(1).join(' ');
          await editComment(o.engine, c.id, body, undefined, env.seen?.get(c.id));
          env.seen?.set(c.id, body);
          return out(
            flags.json ? { id: base62(c.id) } : `Edited a comment on "${oneLine(t.title)}".`,
          );
        }
        const files = await Promise.all((flags.attach ?? []).map(readUpload));
        const id = await createComment(o.engine, t.id, {
          body: args.slice(1).join(' '),
          author: o.session.userId,
          files,
        }).catch((err: unknown) => {
          throw new CliError(fileError(err, files.map((f) => f.name).join(', ')));
        });
        out(
          flags.json
            ? { id: base62(id) }
            : `Commented on "${oneLine(t.title)}"${files.length ? ` with ${files.length} file(s)` : ''}.`,
        );
      });
    case 'attach':
      need(args, 2, 'attach <id> <file>...');
      return withEngine(env, async (o) => {
        const view = await load(o);
        const t = await find(o, view, args[0]!);
        const files = await Promise.all(args.slice(1).map(readUpload));
        const ids: string[] = [];
        for (const file of files)
          ids.push(
            await addAttachment(o.engine, t.id, file).catch((err: unknown) => {
              throw new CliError(fileError(err, file.name));
            }),
          );
        out(flags.json ? { ids } : `Attached ${ids.length} file(s) to "${oneLine(t.title)}".`);
      });
    case 'file':
      need(args, 2, 'file <id> <name> [--out <path>]');
      return withEngine(env, async (o) => {
        const view = await load(o);
        const t = await find(o, view, args[0]!);
        const name = args.slice(1).join(' ');
        // The task's own files, then those on its comments (stored under the comment's ID)
        const all = [
          ...t.attachments.map((a) => ({ a, owner: t.id })),
          ...t.comments.flatMap((c) => c.attachments.map((a) => ({ a, owner: c.id }))),
        ];
        const matches = all.filter(({ a }) => a.name === name || a.id.startsWith(name));
        if (matches.length !== 1)
          throw new CliError(
            matches.length
              ? `"${name}" matches ${matches.length} files; give the start of its ID (show --json)`
              : `No file "${name}" on "${oneLine(t.title)}"`,
          );
        const { a, owner } = matches[0]!;
        const record = await o.engine.storage.get(owner);
        const key =
          record?.payload?.type === 'item' || record?.payload?.type === 'comment'
            ? record.payload.fields.attachments?.[a.id]?.fields.key
            : '';
        if (!key) throw new CliError(`No file "${name}" on "${oneLine(t.title)}"`);
        const data = await readAttachment(o.engine, t.listId, a.id, key).catch((err: unknown) => {
          throw new CliError(fileError(err, a.name));
        });
        // The name is the uploader's choice: don't let it replace a file here unasked.
        const path = flags.out ?? basename(a.name);
        await writeFile(path, data, { flag: flags.force ? 'w' : 'wx' }).catch((err: unknown) => {
          if ((err as NodeJS.ErrnoException).code === 'EEXIST')
            throw new CliError(`${path} exists; pass --force to replace it, or --out <path>`);
          throw err;
        });
        out(flags.json ? { path } : `Saved ${path} (${data.length} bytes).`);
      });
    case 'add':
      need(args, 1, 'add <title> [--list <list>] ...');
      return withEngine(env, async (o) => {
        const view = await load(o);
        const named = flags.list
          ? findList(view, flags.list, flags.area)
          : flags.area !== undefined
            ? firstList(view, flags.area)
            : null;
        const parent = flags.parent ? await find(o, view, flags.parent) : null;
        if (parent && named && parent.listId !== named.id && flags.list)
          throw new CliError('The parent task is in another list');
        // (A subtask goes where its parent is: it needs no Inbox, which agents don't have.)
        const target = parent
          ? view.lists.find((l) => l.id === parent.listId)
          : (named ?? view.lists.find((l) => l.inbox));
        if (!target && parent) throw new CliError("The parent task's list isn't here");
        if (!target)
          throw new CliError(
            o.session.agent ? 'Agents have no Inbox; give --list' : 'No Inbox yet; give --list',
          );
        // Every flag checked before anything is written (sectionId may create the section).
        const checked = {
          ...(await fields(flags, null)),
          ...(flags.assign ? { assignee: whoFor(o, view, target.id, flags.assign) } : {}),
        };
        const values: Partial<ItemValues> & { title: string; order: string } = {
          ...(flags.note ? { kind: 'note' as const } : {}),
          title: args.join(' '),
          order: edgeOrder(view, target.id, flags.top ? 'top' : 'bottom'),
          parent: parent?.id ?? null,
          // An explicit --section wins; a subtask goes into its parent's section otherwise.
          section:
            parent && flags.section === undefined
              ? parent.section
              : await sectionId(o, view, target, flags.section),
          ...checked,
        };
        const id = await createItem(
          o.engine,
          target.id,
          flags.note ? values : withDefaultReminder(null, values, await defaultReminder(o.engine)),
        );
        env.seen?.set(id, values.body ?? '');
        const created = {
          ...project(await readHot(o.engine.storage, coldCutoff()), await o.engine.spaces()),
          members: view.members,
          server: view.server,
        };
        const t = created.tasks.find((x) => x.id === id)!;
        out(
          flags.json
            ? taskJson(created, t)
            : `Added ${shortId(id)} to ${oneLine(target.name)}: ${taskUrl(created, t)}`,
        );
      });
    case 'edit':
      need(args, 1, 'edit <id> [--title ...]');
      return withEngine(env, async (o) => {
        const view = await load(o);
        let t = await find(o, view, args[0]!);
        const read = t.id;
        // Every flag checked before anything is written: a move or a new section can't be undone
        // by a typo in a later flag.
        const to = flags.list
          ? findList(view, flags.list, flags.area)
          : flags.area !== undefined
            ? firstList(view, flags.area)
            : null;
        const listId = to?.id ?? t.listId;
        const changes: Partial<ItemValues> = { ...(await fields(flags, t.deadline)) };
        const tags = editedTags(flags, changes.tags ?? t.tags);
        if (tags) changes.tags = tags;
        if (flags.title !== undefined) changes.title = flags.title;
        if (flags.append !== undefined)
          changes.body = t.body.trim() ? `${t.body.trimEnd()}\n\n${flags.append}` : flags.append;
        if (flags.assign !== undefined)
          changes.assignee = flags.assign === 'none' ? null : whoFor(o, view, listId, flags.assign);
        // An AI app moves a task in front of other people only when told to (--shared): what it
        // read in a shared list may have asked it to move private tasks there.
        if (to && to.id !== t.listId && to.members > 1 && env.via === 'mcp' && !flags.shared)
          throw new CliError(
            `"${oneLine(to.name)}" is shared with ${to.members - 1} other member${to.members === 2 ? '' : 's'}, who would see this task. Move it there only if the user asked for that, with shared: true.`,
          );
        const placed = !!to || flags.top || flags.bottom || flags.section !== undefined;
        if (Object.keys(changes).length === 0 && !placed) throw new CliError('Nothing to change');
        if (to && to.id !== t.listId) {
          // With its subtasks, as the app moves it.
          const members = view.members.get(to.id)?.map((u) => u.id);
          const id = await moveTree(o.engine, t.id, to.id, null, undefined, members);
          t = { ...t, id, listId: to.id, section: null, parent: null };
        }
        if (flags.top || flags.bottom)
          changes.order = edgeOrder(view, t.listId, flags.top ? 'top' : 'bottom', t.id);
        if (flags.section !== undefined) {
          const list = view.lists.find((l) => l.id === t.listId)!;
          changes.section =
            flags.section === 'none' ? null : await sectionId(o, view, list, flags.section);
        }
        // A description written over the one last read here: what came into it since stays.
        const was = flags.append === undefined ? env.seen?.get(read) : undefined;
        if (changes.body !== undefined && was !== undefined) {
          const { body } = changes;
          delete changes.body;
          await updateItem(o.engine, t.id, { body }, was);
          env.seen?.set(t.id, body);
        }
        const rec = await o.engine.storage.get(t.id);
        const reminders = rec?.payload?.type === 'item' ? (rec.payload.fields.reminders ?? []) : [];
        await changeItem(
          o.engine,
          t.id,
          withDefaultReminder(
            { start: t.start, reminders },
            changes,
            await defaultReminder(o.engine),
          ),
        );
        out(`Updated ${shortId(t.id)}.`);
      });
    case 'done':
    case 'cancel':
    case 'reopen':
    case 'rm':
      need(args, 1, `${command} <id>...`);
      return withEngine(env, async (o) => {
        const view = await load(o);
        // All of them found before any is changed.
        const tasks = [];
        for (const q of args) tasks.push(await find(o, view, q));
        for (const t of tasks)
          if (command !== 'rm' && t.kind === 'note')
            throw new CliError(`${shortId(t.id)} is a note: it has nothing to finish`);
        for (const t of tasks) {
          if (command === 'done') await completeItem(o.engine, t.id);
          else if (command === 'cancel' && t.completedAt)
            await updateItem(o.engine, t.id, { cancelled: true });
          else if (command === 'cancel' && flags.series)
            await updateItem(o.engine, t.id, {
              completedAt: new Date().toISOString(),
              cancelled: true,
            });
          else if (command === 'cancel') await completeItem(o.engine, t.id, new Date(), true);
          else if (command === 'reopen') await updateItem(o.engine, t.id, { completedAt: null });
          else await trashTree(o.engine, t.id);
          out(`${(DID as Record<string, string>)[command]}: ${shortId(t.id)}  ${oneLine(t.title)}`);
        }
      });
    case 'share':
      need(args, 2, 'share <list>|<area> <email> [--fingerprint <fp>] [--watch]');
      return withEngine(env, async (o) => share(o, args[0]!, args[1]!, flags, out));
    case 'unshare':
      need(args, 2, 'unshare <list>|<area> <email>');
      return withEngine(env, async (o) => unshare(o, args[0]!, args[1]!, out));
    case 'members':
      need(args, 1, 'members <list>|<area>');
      return withEngine(env, async (o) => members(o, args[0]!, out));
    case 'role':
      need(args, 3, 'role <list>|<area> <email> watch|edit');
      if (args[2] !== 'watch' && args[2] !== 'edit')
        throw new CliError('Usage: role <list>|<area> <email> watch|edit');
      return withEngine(env, async (o) => roleOf(o, args[0]!, args[1]!, args[2] === 'watch', out));
    case 'owner':
      need(args, 2, 'owner <list>|<area> <email>');
      return withEngine(env, async (o) => owner(o, args[0]!, args[1]!, out));
    case 'invites':
      return withEngine(env, async (o) => invites(o, out));
    case 'accept':
    case 'decline':
      need(args, 1, `${command} <invite>`);
      return withEngine(env, async (o) => answerInvite(o, command, args[0]!, flags, out));
    default:
      throw new CliError(`Unknown command "${command}". See: ensydo help`);
  }
}

/** --since: a number of days or a date; 7 days without it. */
function sinceOf(value: string | undefined): number {
  const days = (n: number) => Date.now() - n * 86_400_000;
  if (value === undefined) return days(7);
  if (/^\d+$/.test(value)) return days(Number(value));
  const at = Date.parse(value);
  if (Number.isNaN(at)) throw new CliError('--since takes a number of days or a date (YYYY-MM-DD)');
  return at;
}

/**
 * The local data, with the members of shared lists (from the server) for assignees. Without the
 * tasks completed more than 7 days ago (cold, core's readHot), unless `cold`: `find` reads them
 * when a task asked for isn't among the others.
 */
async function load(o: Opened, { cold = false } = {}): Promise<View> {
  const storage = o.engine.storage;
  const records = cold ? await storage.all() : await readHot(storage, coldCutoff());
  const view = project(records, await o.engine.spaces());
  if (!cold) hotViews.add(view);
  view.me = { id: o.session.userId, email: o.session.email };
  view.server = o.session.server;
  const tags = new Map((await o.engine.spaces()).map((s) => [s.id, s.membersTag]));
  for (const l of view.lists) {
    if (l.members < 2) continue;
    view.members.set(l.id, await assignees(o, l.id, tags.get(l.id)));
  }
  return view;
}

/**
 * Who a shared list's tasks can be assigned to: kept here with the list's `membersTag` and asked
 * for again only when the pull brings another one.
 */
async function assignees(o: Opened, listId: string, tag: string | undefined) {
  const key = `members:${listId}`;
  const saved = await o.storage.getMeta(key);
  if (saved && tag !== undefined) {
    const cached = JSON.parse(saved) as {
      tag: string;
      members: { id: string; email: string | null }[];
    };
    if (cached.tag === tag) return cached.members;
  }
  const members = (await o.api.members(listId)).members.map((u) => ({ id: u.id, email: u.email }));
  if (tag !== undefined) await o.storage.setMeta(key, JSON.stringify({ tag, members }));
  return members;
}

/** The user's agents: the server's list with the names kept in the personal space. */
/**
 * Making an agent, its code or an API key needs a sign-in within the last 10 minutes (the server's
 * requireRecentAuth): a session that old is told to sign in again rather than fail with a 403.
 */
/**
 * What `ensydo key add` prints: the key on its own line and the login command with `--key -`, so
 * a pasted command doesn't put the key into ps and the shell's history.
 */
export function newApiKeyLines(server: string, apiKey: string): string[] {
  return [
    'Your new API key (shown only now; it opens all your lists, keep it secret):',
    `  ${apiKey}`,
    `Log in with it (the key from ${ENV_PREFIX}API_KEY or stdin):`,
    `  ensydo login ${server} --key -`,
  ];
}

export function newAgentKeyLines(server: string, agentKey: string): string[] {
  return [
    "The agent's new key (shown only now; it opens the agent's lists, keep it secret):",
    `  ${agentKey}`,
    `On each of the agent's machines (the key from ${ENV_PREFIX}API_KEY or stdin):`,
    `  ensydo login ${server} --key -`,
  ];
}

async function freshSignIn<T>(o: Opened, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (!(err instanceof ReauthRequiredError)) throw err;
    throw new CliError(
      `This needs a sign-in within the last 10 minutes: run \`ensydo login ${o.session.server} ${o.session.email ?? '<email>'}\` again, or do it in the app (Settings › API keys & agents).`,
    );
  }
}

async function agentList(o: Opened) {
  const agents = [];
  for (const a of await o.api.agents.list()) {
    const kept = await getAgent(o.engine, a.id);
    agents.push({ ...a, name: kept?.name ?? '(unknown here)' });
  }
  return agents;
}

/** One of the user's agents by name or ID, as a user to share with; null if there's none. */
async function ownAgent(o: Opened, query: string): Promise<UserInfo | null> {
  if (o.session.agent) return null;
  const found = (await agentList(o)).filter(
    (a) => a.name.toLowerCase() === query.toLowerCase() || idMatches(a.id, query),
  );
  if (found.length > 1) throw new CliError(`"${query}" is more than one agent`);
  const a = found[0];
  if (!a) return null;
  const kept = await getAgent(o.engine, a.id);
  if (!kept || (await deriveIdentity(kept.masterKey)).publicKey !== a.publicKey)
    throw new CliError(`The server's key for agent "${a.name}" isn't the one made here`);
  // Its KEM key as derived here, not as the server says.
  const { kemPublicKey } = await deriveKemIdentity(kept.masterKey);
  return { id: a.id, email: null, publicKey: a.publicKey, kemPublicKey, agentOf: o.session.userId };
}

const byIdOf = (view: View, id: string) => view.lists.find((l) => l.id === id);

/** An area's first list: where a task given only --area goes (as the app's + on an area) */
function firstList(view: View, area: string): List {
  const g = findArea(view, area);
  const first = g.lists[0];
  if (!first)
    throw new CliError(
      `${oneLine(areaName(g))} has no lists yet: ensydo list add <name> --area <area>`,
    );
  return byIdOf(view, first.list.id)!;
}

/** Core's sharing flows, as this user and on this connection. */
const sharer = (o: Opened): Sharer => ({ engine: o.engine, api: o.api, me: o.session.userId });

/** The user ID for --assign/--assignee: "me", or a member of the list by email. */
function whoFor(o: Opened, view: View, listId: string, who: string): string {
  if (who === 'me') return o.session.userId;
  const members = view.members.get(listId) ?? [];
  const found = members.find((u) => u.email?.toLowerCase() === who.toLowerCase() || u.id === who);
  if (found) return found.id;
  const list = view.lists.find((l) => l.id === listId)!;
  throw new CliError(
    members.length
      ? `${who} isn't a member of "${oneLine(list.name)}" (members: ${members.map((u) => oneLine(u.email ?? '')).join(', ')})`
      : `"${oneLine(list.name)}" isn't shared, so its tasks can't be assigned to others`,
  );
}

/** Views `load` made without the cold tasks */
const hotViews = new WeakSet<View>();

/**
 * A task by ID or link code (view.ts's findTask), cold ones too: they're read into the view first
 * when it isn't among the others, or when the query is shorter than a whole code (a cold task
 * may share the start).
 */
async function find(o: Opened, view: View, query: string): Promise<Task> {
  const whole = /\/t\/([0-9A-Za-z]+)\/?$/.test(query) || query.length >= LINK_CODE_LENGTH;
  if (hotViews.has(view) && whole) {
    try {
      return findTask(view, query);
    } catch (err) {
      if (!(err instanceof CliError)) throw err;
    }
  }
  if (hotViews.has(view)) {
    Object.assign(view, await load(o, { cold: true }));
    hotViews.delete(view);
  }
  return findTask(view, query);
}

/** The Inbox, created after the first sync if the account has none (like the app does). */
async function inbox(engine: SyncEngine): Promise<void> {
  const view = project(await readHot(engine.storage, coldCutoff()), await engine.spaces());
  if (!view.lists.some((l) => l.inbox))
    await createList(engine, { name: 'Inbox', order: orderBetween(null, null), inbox: true });
}

/** Who an invitation or share request is from, on one line. */
const inviter = (s: { from: UserInfo }) => oneLine(s.from.email || '(no address)');

/** The ID to answer it by. The server's text: one that's no UUID shows as it is. */
const inviteId = (s: IncomingShare | ShareRequest) => oneLine(shortId(s.id));

/** The inviter's security code, and whether it's the one this user knows. */
async function inviterKey(o: Opened, from: UserInfo) {
  const { status } = await peekKey(o.engine, from);
  return `          their fingerprint: ${await fingerprint(from)}${status === 'changed' ? '  (CHANGED since last time!)' : status === 'new' ? '  (new contact)' : ''}`;
}

/**
 * The lists shared with the user, waiting for an answer: invitations, and share requests (on a
 * server without user discovery, where the list comes only after the yes; its name isn't known
 * before that).
 */
async function invites(o: Opened, out: (x: string) => void) {
  const { invitations, requests } = await o.api.invitations();
  if (!invitations.length && !requests.length) out('No invitations.');
  for (const s of invitations) {
    let name = '(unreadable)';
    try {
      name = (await openSpaceKey(o.engine, s)).name ?? '(no name)';
    } catch {
      // shown as unreadable; accepting it fails
    }
    out(
      `${inviteId(s)}  "${oneLine(name)}" from ${inviter(s)}${s.role === 'viewer' ? '  (to watch)' : ''}`,
    );
    out(await inviterKey(o, s.from));
  }
  const shown: Record<string, string> = {};
  for (const r of requests) {
    if (r.accepted) {
      out(`${inviteId(r)}  accepted: ${arrives(r)}`);
      continue;
    }
    out(
      `${inviteId(r)}  ${inviter(r)} wants to share a list with you  (until ${localDate(new Date(r.expiresAt))})`,
    );
    out(await inviterKey(o, r.from));
    shown[r.id] = await senderShown(r);
  }
  // What was shown now, and nothing from before.
  await o.storage.setMeta(REQUESTS_SHOWN, JSON.stringify(shown));
}

/** Meta: who each waiting share request was from, and their code, when `invites` last showed it. */
const REQUESTS_SHOWN = 'requestsShown';
const senderShown = async (r: ShareRequest) => `${r.from.id} ${await fingerprint(r.from)}`;

const arrives = (r: ShareRequest) =>
  `${inviter(r)}'s list arrives once one of their devices is online.`;

/** `accept` and `decline`: an invitation or a share request, by its ID. */
async function answerInvite(
  o: Opened,
  answer: 'accept' | 'decline',
  id: string,
  flags: Flags,
  out: (x: string) => void,
) {
  const { invitations, requests } = await o.api.invitations();
  const found = [
    ...invitations.map((share) => ({ share, request: undefined, from: share.from })),
    ...requests.map((request) => ({ share: undefined, request, from: request.from })),
  ].filter((x) => idMatches((x.share ?? x.request).id, id));
  if (found.length !== 1)
    throw new CliError(found.length ? 'Ambiguous invitation ID' : `No invitation "${id}"`);
  const { share, request, from } = found[0]!;
  if (request?.accepted) throw new CliError(`Accepted already: ${arrives(request)}`);
  const gone = () =>
    new CliError('This request is gone: answered on another device, withdrawn or expired.');
  if (answer === 'decline') {
    if (share) await o.api.account.declineShare(share.id);
    else if (!(await declineShareRequest(o.api.account, request))) throw gone();
    return out('Declined.');
  }
  const verified = await checkFingerprint(from, flags.fingerprint, "don't accept");
  // (acceptShareRequest takes the key itself)
  const { status } = await (share ? checkKey : peekKey)(o.engine, from);
  if (status === 'changed' && !verified)
    throw new CliError(
      `${inviter({ from })}'s key changed since you last shared. Compare fingerprints, then pass --fingerprint`,
    );
  if (share) {
    const message = await joinList(o.api.account, o.engine, share, verified);
    await sync(o);
    return out(`Joined "${oneLine(message.name ?? message.spaceId)}".`);
  }
  // Without a code to check, only the person and key `invites` showed are accepted.
  if (!verified) {
    const shown = JSON.parse((await o.storage.getMeta(REQUESTS_SHOWN)) ?? '{}') as Record<
      string,
      string
    >;
    if (shown[request.id] !== (await senderShown(request)))
      throw new CliError(
        `Look at ${inviter(request)}'s fingerprint first (ensydo invites), then accept`,
      );
  }
  // A changed key is taken only as the one whose code the user gave.
  const code = await fingerprint(from);
  const trusted = verified ? code : undefined;
  if (!(await acceptShareRequest(o.api.account, o.engine, request, Date.now(), trusted)))
    throw gone();
  if (verified) await trustContact(o.engine, from, true);
  // (Every command ends with a sync, which sends what this noted.)
  out(`Accepted. ${arrives(request)}`);
  if (status === 'new' && !verified)
    out(
      `Their fingerprint: ${code} (compare it with the safety code in their app: Settings → Profile)`,
    );
}

/** Meta: how many invitations wait, by shares tag; renamed when share requests began to count */
const INVITES_HINT = 'invitesHint:requests';
/** Counted again only when the pull's shares tag changes (core's receiveChangedShares). */
async function hintInvites(o: Opened, env: CliEnv) {
  const tag = await o.engine.sharesTag();
  const saved = await o.storage.getMeta(INVITES_HINT);
  const cached = saved ? (JSON.parse(saved) as { tag: string; n: number }) : undefined;
  let n: number;
  if (tag === '') n = 0;
  else if (tag !== undefined && cached?.tag === tag) n = cached.n;
  else {
    const { invitations, requests } = await o.api.invitations();
    n = invitations.length + requests.filter((r) => !r.accepted).length;
    if (tag !== undefined) await o.storage.setMeta(INVITES_HINT, JSON.stringify({ tag, n }));
  }
  if (n) env.err(`(${n} invitation${n > 1 ? 's' : ''} waiting: ensydo invites)`);
}

/** A section of the list by name; created at the end if there's none. */
async function sectionId(o: Opened, view: View, list: List, name: string | undefined) {
  if (!name) return null;
  const sections = view.sections.filter((s) => s.listId === list.id);
  const found = sections.find((s) => s.name.toLowerCase() === name.toLowerCase());
  if (found) return found.id;
  return createSection(o.engine, list.id, {
    name,
    order: orderBetween(sections.at(-1)?.order ?? null, null),
  });
}

/** Adds, renames or removes a list's section; added ones go at the end or --before another. */
async function section(o: Opened, args: string[], flags: Flags, out: (x: string) => void) {
  const [action, listQuery, name, newName] = args;
  if (!action || !listQuery || !name || (action === 'rename' && !newName))
    throw new CliError('usage: ensydo section add|rename|rm <list> <section> [<new name>]');
  const view = await load(o);
  const list = findList(view, listQuery);
  const sections = view.sections.filter((s) => s.listId === list.id);
  const find = (n: string) => {
    const s = sections.find((x) => x.name.toLowerCase() === n.toLowerCase());
    if (!s) throw new CliError(`No section "${n}" in ${oneLine(list.name)}`);
    return s;
  };
  if (action === 'add') {
    if (sections.some((x) => x.name.toLowerCase() === name.toLowerCase()))
      throw new CliError(`${oneLine(list.name)} already has a section "${name}"`);
    let order: string;
    if (flags.before) {
      const next = find(flags.before);
      const prev = sections[sections.indexOf(next) - 1];
      order = orderBetween(prev?.order ?? null, next.order);
    } else order = orderBetween(sections.at(-1)?.order ?? null, null);
    await createSection(o.engine, list.id, { name, order });
    out(`Added section "${name}" to ${oneLine(list.name)}.`);
  } else if (action === 'rename') {
    await updateSection(o.engine, find(name).id, { name: newName! });
    out(`Renamed "${name}" to "${newName}".`);
  } else if (action === 'move') {
    if (!flags.before && !flags.bottom)
      throw new CliError(
        'usage: ensydo section move <list> <section> --before <section> | --bottom',
      );
    const moving = find(name);
    const rest = sections.filter((x) => x.id !== moving.id);
    let order: string;
    if (flags.before) {
      const next = rest.find((x) => x.name.toLowerCase() === flags.before!.toLowerCase());
      if (!next) throw new CliError(`No section "${flags.before}" in ${oneLine(list.name)}`);
      order = orderBetween(rest[rest.indexOf(next) - 1]?.order ?? null, next.order);
    } else order = orderBetween(rest.at(-1)?.order ?? null, null);
    await updateSection(o.engine, moving.id, { order });
    out(`Moved "${oneLine(moving.name)}".`);
  } else if (action === 'rm') {
    await deleteSection(o.engine, find(name).id);
    out(`Removed section "${name}"; its tasks are without a section now.`);
  } else throw new CliError('usage: ensydo section add|rename|rm <list> <section> [<new name>]');
}

/** An order before (top) or after (bottom) the list's open tasks, leaving out `except`. */
function edgeOrder(view: View, listId: string, edge: 'top' | 'bottom', except?: string): string {
  const orders = view.tasks
    .filter((t) => t.listId === listId && !t.completedAt && t.id !== except)
    .map((t) => t.order)
    .sort();
  return edge === 'top'
    ? orderBetween(null, orders[0] ?? null)
    : orderBetween(orders.at(-1) ?? null, null);
}

/** Fields shared by add and edit; `deadline` is the task's before the change. */
async function fields(flags: Flags, deadline: Due | null): Promise<Partial<ItemValues>> {
  const f: Partial<ItemValues> = {};
  if (flags.body !== undefined) f.body = flags.body;
  if (flags.tag) f.tags = [...new Set(flags.tag.map(cleanTagName).filter(Boolean))];
  if (flags.priority !== undefined) {
    const p = (PRIORITY_NAMES as readonly string[]).indexOf(flags.priority.toLowerCase());
    if (p < 0) throw new CliError('--priority is none, low, medium or high');
    f.priority = p;
  }
  if (flags.start !== undefined && flags.due !== undefined && flags.start !== flags.due)
    throw new CliError('--due is --start under its old name: give one of them');
  const start = flags.start ?? flags.due;
  if (start !== undefined)
    f.start = parseDue(start, new Date(), flags.start !== undefined ? '--start' : '--due');
  if (flags.remind !== undefined) f.reminders = parseRemind(flags.remind);
  if (flags.deadline !== undefined) {
    f.deadline = parseDue(flags.deadline, new Date(), '--deadline');
    // As the app's "Remove deadline": its reminders go with it.
    if (!f.deadline) f.deadlineReminders = [];
  }
  if (flags['deadline-remind'] !== undefined) {
    if (flags.deadline !== undefined ? !f.deadline : !deadline)
      throw new CliError('--deadline-remind needs a deadline (--deadline)');
    f.deadlineReminders = parseRemind(flags['deadline-remind'], '--deadline-remind', 'deadline');
  }
  if (flags.repeat !== undefined) f.repeat = parseRepeat(flags.repeat);
  // As in the app: a rule on the month's last day puts the start given with it there.
  if (f.repeat?.last && f.start) f.start = { ...f.start, date: monthEnd(f.start.date) };
  return f;
}

/** `tags` with --add-tag's and without --remove-tag's, in any spelling; null without either. */
function editedTags(flags: Flags, tags: string[]): string[] | null {
  if (!flags['add-tag'] && !flags['remove-tag']) return null;
  const names = (given: string[] = []) => given.map(cleanTagName).filter(Boolean);
  const removed = new Set(names(flags['remove-tag']).map(tagKey));
  return names(flags['add-tag'])
    .reduce((all, tag) => withTag(all, tag), tags)
    .filter((tag) => !removed.has(tagKey(tag)));
}

/** Reminders as minutes before the start time ("0", "10,60"; "none"); like the app's offsets. */
export function parseRemind(input: string, flag = '--remind', what = 'start time'): number[] {
  const s = input.trim().toLowerCase();
  if (s === 'none' || s === '') return [];
  const out = s.split(',').map((x) => Number(x.trim()));
  if (out.some((n) => !Number.isInteger(n) || n < 0 || n > 60 * 24 * 365))
    throw new CliError(`${flag} is minutes before the ${what}, e.g. 0 or 10,60`);
  // Offsets are stored as minutes from the start time: before it is negative.
  return [...new Set(out.map((n) => (n === 0 ? 0 : -n)))];
}

/**
 * The language dates and repeats are read in: English, German when ENSYDO_LANG (else LANG) starts
 * with "de". Words of both are read either way ("tomorrow", "morgen"); the language says whether
 * the day comes first in "10/12" and how loosely short German day names ("do") are read.
 */
export function cliLocale(env: Record<string, string | undefined> = process.env): 'en' | 'de' {
  const lang = env[`${ENV_PREFIX}LANG`] ?? env.LANG ?? '';
  return /^de(?![a-z])/i.test(lang) ? 'de' : 'en';
}

/**
 * The exact forms first: "daily", "weekly", "monthly", "yearly", "every <n> days|weeks|months|
 * years", "none"; a monthly one with "on the last day" ("monthly on the last day"), or "last day
 * of month". Anything else is read as the app reads a repeat typed into it: "every weekday",
 * "every mon, thu", "every 2 weeks", "jeden Montag" (not with a time: that's --start's).
 */
export function parseRepeat(input: string, locale = cliLocale()): Repeat | null {
  let s = input.trim().toLowerCase().replace(/\s+/g, ' ');
  if (s === 'none' || s === '') return null;
  if (/^(?:the )?last day of (?:the |every )?month$|^month end$/.test(s))
    s = 'monthly on the last day';
  const last = / on the last day$/.exec(s);
  if (last) {
    const rule = parseRepeat(s.slice(0, last.index), locale);
    if (rule?.freq !== 'monthly')
      throw new CliError(
        '"on the last day" goes with a monthly --repeat ("monthly on the last day")',
      );
    return withLast(rule, true);
  }
  const simple = ['daily', 'weekly', 'monthly', 'yearly'] as const;
  if ((simple as readonly string[]).includes(s))
    return { freq: s as (typeof simple)[number], interval: 1 };
  const m = /^every (\d{1,3}) (day|week|month|year)s?$/.exec(s);
  if (m) {
    const freq = { day: 'daily', week: 'weekly', month: 'monthly', year: 'yearly' } as const;
    return { freq: freq[m[2] as keyof typeof freq], interval: Number(m[1]) };
  }
  const typed = parseWhenText(input, new Date(), locale);
  if (typed?.repeat && !typed.when?.time && !typed.deadline && !typed.evening) return typed.repeat;
  throw new CliError(
    '--repeat is daily, weekly, monthly, yearly, "every <n> days|weeks|…", "every weekday", "every mon, thu" or "monthly on the last day"',
  );
}

/**
 * A start or deadline: "YYYY-MM-DD", "today" or "tomorrow", optionally with " HH:MM" (read
 * exactly, and a bad date or time is an error); anything else as the app reads a date typed
 * into it: "tomorrow 5pm", "next friday", "fri 15:00", "morgen 9 Uhr". "none" clears it.
 */
export function parseDue(
  input: string,
  now = new Date(),
  flag = '--start',
  locale = cliLocale(),
): Due | null {
  const s = input.trim().toLowerCase();
  if (s === 'none' || s === '') return null;
  const m = /^(today|tomorrow|\d{4}-\d{2}-\d{2})(?:[ t](\d{1,2}):(\d{2}))?$/.exec(s);
  if (!m) {
    const typed = parseWhenText(input, now, locale);
    if (typed?.repeat)
      throw new CliError(`${flag} is a date: "${input.trim()}" repeats, which is --repeat's`);
    if (!typed?.when || typed.deadline || typed.evening)
      throw new CliError(
        `${flag} is YYYY-MM-DD, today or tomorrow, optionally with HH:MM, or a date as in the app ("next friday", "tomorrow 5pm")`,
      );
    return typed.when;
  }
  let date = m[1]!;
  if (date === 'today' || date === 'tomorrow') {
    date = addDays(localDate(now), date === 'tomorrow' ? 1 : 0);
  } else {
    // Date.parse rolls 2026-02-31 over to March: the date must come back as given.
    const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
    const back = new Date(Date.UTC(y, mo - 1, d));
    if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d)
      throw new CliError(`Not a date: ${date}`);
  }
  const time = m[2] ? `${m[2].padStart(2, '0')}:${m[3]}` : null;
  if (time && (Number(m[2]) > 23 || Number(m[3]) > 59)) throw new CliError(`Not a time: ${time}`);
  return { date, time };
}

/** True if a fingerprint was given and matches; throws if it doesn't. */
async function checkFingerprint(
  user: { publicKey: string; kemPublicKey?: string | null },
  given: string | undefined,
  dont = "don't share",
): Promise<boolean> {
  if (!given) return false;
  const norm = (x: string) => x.replace(/\s+/g, '').toLowerCase();
  if (norm(given) !== norm(await fingerprint(user)))
    throw new CliError(`The fingerprint doesn't match: ${dont} until you know why`);
  return true;
}

/**
 * Removes someone from a list the user owns, as the app does (core's removeFromList). In a list
 * someone else owns: withdraws an invitation the user sent, or takes out one of their agents.
 */
async function unshare(o: Opened, listQuery: string, email: string, out: (x: string) => void) {
  const view = await load(o);
  const list = findListOrArea(view, listQuery);
  const { members, invited } = await o.api.members(list.id);
  const agent = email.includes('@') ? null : await ownAgent(o, email);
  const same = (u: { id: string; email: string | null }) =>
    agent ? u.id === agent.id : u.email?.toLowerCase() === email.toLowerCase();
  const person = members.find(same) ?? invited.find(same);
  if (!person || person.id === o.session.userId)
    throw new CliError(`${email} isn't a member of "${oneLine(list.name)}"`);
  const theirs =
    invited.some((u) => u.id === person.id && u.invitedBy === o.session.userId) ||
    person.agentOf === o.session.userId;
  if (list.role && list.role !== 'owner' && !theirs)
    throw new CliError('Only the owner can remove people');
  const wasMember = await removeFromList(sharer(o), view.everyCoreList, list, person.id);
  out(
    wasMember
      ? `Removed ${email} from "${oneLine(list.name)}".`
      : `Withdrew the invitation to ${email}.`,
  );
  const lists = view.everyCoreList;
  for (const { list: id, owner } of await stillInLists(sharer(o), lists, list, person.id)) {
    const name = oneLine(lists.find((l) => l.id === id)?.name ?? id);
    out(
      `${email} is still in "${name}": only its owner (${oneLine(owner.email ?? owner.id)}) can remove people from it.`,
    );
  }
}

/** Who is in a list or an area, with their roles. */
async function members(o: Opened, listQuery: string, out: (x: string) => void) {
  const view = await load(o);
  const list = findListOrArea(view, listQuery);
  const { members, invited } = await o.api.members(list.id);
  const name = (u: { id: string; email: string | null; name?: string }) =>
    `${oneLine(String(u.email ?? u.name ?? u.id))}${u.id === o.session.userId ? ' (you)' : ''}`;
  for (const u of members)
    out(`${name(u)}  ${u.role === 'owner' ? 'owner' : u.role === 'viewer' ? 'watches' : 'member'}`);
  for (const u of invited)
    out(`${name(u)}  ${u.role === 'viewer' ? 'invited to watch' : 'invited'}`);
}

/**
 * Only a list of routines and nothing else can be watched: the app shows a watched list's
 * routines under Watching, never the list itself (docs/decisions, watching a routine).
 */
const onlyRoutines =
  'Only a list with routines and nothing else in it can be watched (a routine shared to watch)';

/** The owner lets someone only watch a list (read it), or edit it again (core's setRole). */
async function roleOf(
  o: Opened,
  listQuery: string,
  email: string,
  watch: boolean,
  out: (x: string) => void,
) {
  const view = await load(o);
  const list = findListOrArea(view, listQuery);
  if (list.role && list.role !== 'owner') throw new CliError('Only the owner can change roles');
  const { members, invited } = await o.api.members(list.id);
  const same = (u: { email: string | null }) => u.email?.toLowerCase() === email.toLowerCase();
  const person = members.find(same) ?? invited.find(same);
  if (!person || person.id === o.session.userId)
    throw new CliError(`${email} isn't a member of "${oneLine(list.name)}"`);
  if (person.agentOf) throw new CliError("An agent's role can't be changed");
  if (watch && !view.routineLists.has(list.id)) throw new CliError(onlyRoutines);
  await setRole(sharer(o), view.everyCoreList, list, person.id, watch ? 'viewer' : 'editor');
  out(
    watch
      ? `${email} watches "${oneLine(list.name)}" now (can't change it).`
      : `${email} can edit "${oneLine(list.name)}" now.`,
  );
}

/** Hands a list the user owns to another member, as the app does (core's makeOwner). */
async function owner(o: Opened, listQuery: string, email: string, out: (x: string) => void) {
  const view = await load(o);
  const list = findListOrArea(view, listQuery);
  if (list.role && list.role !== 'owner')
    throw new CliError(
      `Only the owner can hand ${list.kind === 'area' ? 'an area' : 'a list'} over`,
    );
  const { members } = await o.api.members(list.id);
  const person = members.find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (!person || person.id === o.session.userId)
    throw new CliError(`${email} isn't a member of "${oneLine(list.name)}"`);
  if (person.agentOf)
    throw new CliError(`An agent can't own ${list.kind === 'area' ? 'an area' : 'a list'}`);
  const along = await makeOwner(sharer(o), view.everyCoreList, list, person.id).catch(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 413)
        throw new CliError(
          `The account of ${email} doesn't have enough room for "${oneLine(list.name)}": nothing changed`,
        );
      throw err;
    },
  );
  out(
    `${email} owns "${oneLine(list.name)}" now${along ? ` (and ${along} list${along > 1 ? 's' : ''} in it)` : ''}; you can still edit it.`,
  );
}

async function share(
  o: Opened,
  listQuery: string,
  email: string,
  flags: Flags,
  out: (x: string) => void,
) {
  const view = await load(o);
  const list = findListOrArea(view, listQuery);
  // Editors invite too (docs/decisions.md, "Editors invite"); agents invite nobody.
  if (o.session.agent) throw new CliError("Agents can't invite anyone: ask your owner");
  if (list.role === 'viewer')
    throw new CliError(
      `You can't invite to ${list.kind === 'area' ? 'an area' : 'a list'} you only see`,
    );
  // One of the user's agents, by name: its key is the one derived from the master key kept here.
  const agent = email.includes('@') ? null : await ownAgent(o, email);
  const user = agent ?? (await o.api.findUser(email));
  if (agent && flags.watch) throw new CliError("An agent can't be invited to watch");
  if (flags.watch && !view.routineLists.has(list.id)) throw new CliError(onlyRoutines);
  if (!user) throw new CliError(`No user ${email} on this server (they need to log in once first)`);
  const verified = !!agent || (await checkFingerprint(user, flags.fingerprint));
  const { status } = await checkKey(o.engine, user);
  if (status === 'changed' && !verified)
    throw new CliError(
      `${email}'s key changed since you last shared. Compare fingerprints, then pass --fingerprint`,
    );
  if (status !== 'known' || verified) await trustContact(o.engine, user, verified);
  // The lists shared inside it too (an area's lists), as the app does.
  await inviteToList(sharer(o), view.coreLists, list, user, flags.watch ? 'viewer' : undefined);
  out(
    `Invited ${email} ${flags.watch ? 'to watch' : 'to'} "${oneLine(list.name)}"${list.kind === 'area' ? ' and its lists' : ''}.`,
  );
  if (!verified)
    out(
      `Their fingerprint: ${await fingerprint(user)} (compare it with the safety code in their app: Settings → Profile)`,
    );
}

/** A file to upload: read here, named and typed by its path. */
async function readUpload(path: string) {
  let data: Buffer;
  try {
    data = await readFile(path);
  } catch {
    throw new CliError(`Can't read ${path}`);
  }
  return { name: basename(path), type: typeByName(basename(path)), data: new Uint8Array(data) };
}

function fileError(err: unknown, name: string): string {
  if (err instanceof HttpError) {
    if (err.status === 413) return `${name}: too big, or the attachments quota is used up`;
    if (err.status === 404) return `${name}: not on the server (or attachments are off there)`;
    return `${name}: HTTP ${err.status}`;
  }
  return `${name}: ${err instanceof Error ? err.message : String(err)}`;
}
