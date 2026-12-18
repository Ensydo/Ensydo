/**
 * The CLI's commands, once: `ensydo help` prints this list (help below) and the docs site renders
 * it as the command reference (apps/site, CommandTable.astro, /docs/cli/commands/). commands.test.ts
 * fails when a command `run()` takes or a flag it parses is missing here, or the docs page lacks a
 * group. No imports: the site's build reads this file on its own (apps/site/Dockerfile).
 */

/** The prefix of the CLI's environment variables (packages/core's ENV_PREFIX). */
const ENV = 'ENSYDO_';

export interface Command {
  /**
   * How it's typed, without the leading `ensydo `: the first line, then continuation lines (help
   * indents those). Flags are written as `--name`, so the test finds them.
   */
  usage: [string, ...string[]];
  /** What it does, plain text (help wraps it; the site renders it as Markdown). '' for none. */
  text: string;
}

export interface CommandGroup {
  /** The heading: help prints `<title> (<note>):`, the docs page has `## <title>` */
  title: string;
  note?: string;
  commands: Command[];
}

export const COMMAND_GROUPS: CommandGroup[] = [
  {
    title: 'Account',
    note: `password accounts; the password comes from ${ENV}PASSWORD or stdin`,
    commands: [
      { usage: ['login <server> <email>'], text: 'log in and unlock this device' },
      {
        usage: ['login <server> --agent <code>'],
        text: "pair this machine as an agent (code from the app's Settings → External access; it sees the lists its owner adds it to)",
      },
      {
        usage: ['login <server> --key <key>'],
        text: `log in as yourself with an API key (Settings → External access; it opens all your lists), or as an agent with an agent key (each machine gets a login of its own); --key - takes it from ${ENV}API_KEY or stdin, off the command line`,
      },
      {
        usage: ['signup <server> <email>'],
        text: `create an account (if the server allows it; a server with email mails a code first: ${ENV}CODE or stdin)`,
      },
      {
        usage: ['logout [--force]'],
        text: "deletes the local data; not while changes made here haven't reached the server (--force drops them; a login as another account checks the same)",
      },
      { usage: ['whoami'], text: 'account, server and key fingerprint' },
      {
        usage: ['data-check'],
        text: "reads every record of this account with the Rust kernel too and compares (the Rust core's data gate): counts per type and the IDs of any record read differently, never contents; exits 1 on any. Only reads: nothing changes here or on the server",
      },
    ],
  },
  {
    title: 'Tasks',
    note: "<id> is the start of a task's ID as ls shows it, or its link",
    commands: [
      {
        usage: [
          'ls [<list>] [--area <area>] (every list in it) [--done | --wontdo | --all] [--tag <t>]',
          '[--section <s>] [--mine | --assignee <email>]',
          '[--search <text>] [--json]',
        ],
        text: "--search looks in titles, descriptions, checklists, file names, tags, comments; as the app's search: any case and accents, ä as ae, ß as ss, a typo",
      },
      { usage: ['show <id> [--json]'], text: '' },
      {
        usage: [
          'add <title> [--note] [--list <list>] [--area <area>] (alone: its first list)',
          '[--section <s>]',
          '[--parent <id>] [--body <md>]',
          '[--tag <t>]... [--priority low|medium|high]',
          '[--start YYYY-MM-DD[ HH:MM]|today|tomorrow|"next friday 5pm"]',
          '[--remind <minutes before start>[,...]]',
          '[--repeat daily|weekly|monthly|yearly|"every <n> days"|"every weekday"|',
          '"monthly on the last day"]',
          '[--deadline YYYY-MM-DD[ HH:MM]|today|tomorrow|"fri 3pm"]',
          '[--deadline-remind <minutes before>[,...]]',
          '[--assign <email>|me] (to a member of a shared list) [--top] (default: bottom)',
        ],
        text: '',
      },
      {
        usage: [
          'edit <id> [--title <t>] [--body <md>] [--append <md>] [--tag <t>]... (replaces tags)',
          '[--priority ...] [--start ...|none] [--section <s>|none] [--list <list>] [--area <area>]',
          '[--remind ...|none] [--repeat ...|none] [--assign <email>|me|none] [--top | --bottom]',
          '[--deadline ...|none] [--deadline-remind ...|none] [--shared]',
        ],
        text: '--shared: lets ensydo mcp (an AI app) move a task into a list shared with others. Dates and repeats are read as the app reads them: "tomorrow 5pm", "every 2 weeks", "every mon, thu", "morgen 9 Uhr"; with ENSYDO_LANG=de or a German LANG the day comes first in "10/12". --start is when it starts, --due the same (its old name); a deadline is when it must be done by and moves with a repeating start; none clears the deadline with its reminders.',
      },
      {
        usage: ['comment <id> <md>', '[--attach <file>]...', '[--edit <comment id>]'],
        text: 'adds a comment (Markdown); show lists them. --attach: with files on it (screenshots go here, encrypted here). --edit: replaces one of your comments instead (IDs: show --json)',
      },
      {
        usage: ['attach <id> <file>...'],
        text: "attaches files (encrypted here, up to the server's limit)",
      },
      {
        usage: ['file <id> <name> [--out <path>] [--force]'],
        text: 'downloads a file of the task or its comments (default: its name, here; --force replaces an existing file)',
      },
      { usage: ['done <id>...'], text: 'a repeating task moves to its next date' },
      {
        usage: ['cancel <id>... [--series]'],
        text: `closes as "Won't do" (not done, not deleted; [-] in ls --done); a repeating task: just this occurrence, --series all of it`,
      },
      { usage: ['reopen <id>...'], text: "done or won't do" },
      {
        usage: ['rm <id>...'],
        text: 'moves to the trash (restore in the app, 30 days)',
      },
      {
        usage: ['activity [--since <days>|<YYYY-MM-DD>] [--json]'],
        text: "what others did in shared lists that concerns you (default: 7 days), as the app's notifications would have said it",
      },
    ],
  },
  {
    title: 'Agents',
    note: 'yours: they work in the lists you add them to, under their own name',
    commands: [
      { usage: ['agents'], text: "your agents and where they're paired" },
      {
        usage: ['agent add <name>'],
        text: 'makes one and prints a one-time code to pair it with',
      },
      {
        usage: ['agent connect <name>'],
        text: 'a new code (another machine, or after signing it out)',
      },
      {
        usage: ['agent key <agent> [key name]'],
        text: 'a reusable key for the agent, printed once: each machine logs in with it (login --key)',
      },
    ],
  },
  {
    title: 'Feedback',
    note: 'Admin › Feedback, for admins and the agents they allow; agents only draft',
    commands: [
      {
        usage: ['feedback ls [--all] [--json]'],
        text: 'threads waiting for us (new, or the sender wrote again)',
      },
      {
        usage: ['feedback show <id> [--json]'],
        text: "a thread: messages, the sender's email, device info, draft",
      },
      {
        usage: ['feedback draft <id> <text>'],
        text: 'a reply draft; an admin sends it from the app. No sending here, ever: every reply goes out when a person presses Send.',
      },
    ],
  },
  {
    title: 'API keys',
    note: 'log in as you, for scripts; a key opens all your lists: for an assistant, use an agent',
    commands: [
      { usage: ['keys [--json]'], text: 'your API keys, with when each was last used' },
      { usage: ['key add <name>'], text: 'makes one and prints it, once' },
      {
        usage: ['key revoke <name>|<id>'],
        text: 'the key and every login made with it end',
      },
    ],
  },
  {
    title: 'Areas, lists and sharing',
    note: 'every list is in an area; an area holds lists, no tasks',
    commands: [
      {
        usage: ['lists [--area <area>] [--json]'],
        text: 'the lists, grouped by area as in the app',
      },
      {
        usage: ['list add <name> [--area <area>]'],
        text: 'default: your first area; in a shared area: shared with its members',
      },
      { usage: ['area add <name>'], text: '' },
      { usage: ['section add <list> <name> [--before <section>]'], text: '' },
      { usage: ['section rename <list> <section> <new name>'], text: '' },
      { usage: ['section move <list> <section> --before <section> | --bottom'], text: '' },
      { usage: ['section rm <list> <section>'], text: 'its tasks stay, without a section' },
      {
        usage: ['share <list>|<area> <email>|<agent name> [--fingerprint <fp>] [--watch]'],
        text: "the owner and editors invite; agents don't; an area's lists come along; --watch: they can only read it",
      },
      { usage: ['members <list>|<area>'], text: "who's in a list or an area, and their roles" },
      {
        usage: ['role <list>|<area> <email> watch|edit'],
        text: 'the owner lets someone only watch (read) a list, or edit it again',
      },
      {
        usage: ['unshare <list>|<area> <email>|<agent name>'],
        text: 'removes a member (owners; new list key), withdraws an invitation you sent, or takes your agent out',
      },
      {
        usage: ['owner <list>|<area> <email>'],
        text: 'hands a list or an area you own (and the lists shared in it) to another member; you stay as an editor',
      },
      { usage: ['invites'], text: 'lists shared with you, waiting for an answer' },
      { usage: ['accept <invite> [--fingerprint <fp>]'], text: '' },
      { usage: ['decline <invite>'], text: '' },
      { usage: ['sync'], text: '' },
      {
        usage: ['mcp'],
        text: 'an MCP server on stdin/stdout for Claude and other AI apps on this machine, as this login (read, add, edit, move, complete, comment; nothing deletes or shares). Claude Code: claude mcp add ensydo -- ensydo mcp. Claude Desktop and others: command ensydo, argument mcp (the README has the config). Its changes show in the app as "via AI app"',
      },
    ],
  },
];

/** What help prints after the commands, and the docs page under them. */
export const COMMAND_NOTES: string[] = [
  `<list> is a list's name (any case), "<area> › <name>" (or <area>/<name>) where names repeat, or the start of its ID; never an area. <area> is an area's name or the start of its ID ("Personal" and "Shared with you" too). Without --list or --area, add uses the Inbox.`,
  "Sections given by name are created if they don't exist yet. Add --json to ls, show, lists, add.",
  `A change saved here that couldn't reach the server yet still exits 0, with a warning on stderr: the next command sends it (don't repeat the command). ${ENV}DEBUG=1 prints stack traces.`,
];

/** The first line of `ensydo help` */
export const HELP_TITLE =
  'ensydo: the Ensydo app from the command line (end-to-end encrypted, like the app)';

const WIDTH = 100;
/** Where a command's text starts in help: beside a short usage, or on the lines under it */
const BESIDE = 36;
const BELOW = 34;

/** Words into lines of at most `width` characters, each prefixed with `indent`. */
function wrap(text: string, indent: string, width = WIDTH): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && indent.length + line.length + 1 + word.length > width) {
      lines.push(indent + line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(indent + line);
  return lines;
}

/** One command as help prints it: usage on the left, its text from column 34 (or below). */
function helpLines({ usage, text }: Command): string[] {
  const [first, ...more] = usage;
  const head = `  ensydo ${first}`;
  const rest = more.map((l) => `          ${l}`);
  // The text beside the usage when the usage is one short line, else under it.
  if (!more.length && text && head.length < BESIDE - 1) {
    const [line, ...lines] = wrap(text, ' '.repeat(BESIDE));
    return [head.padEnd(BESIDE) + line!.trimStart(), ...lines];
  }
  return [head, ...rest, ...wrap(text, ' '.repeat(BELOW))];
}

/** `ensydo help`: every group with its commands, then the notes. */
export function helpText(groups = COMMAND_GROUPS, notes = COMMAND_NOTES): string {
  const parts = [HELP_TITLE];
  for (const g of groups)
    parts.push(
      [`${g.title}${g.note ? ` (${g.note})` : ''}:`, ...g.commands.flatMap(helpLines)].join('\n'),
    );
  parts.push(notes.map((n) => wrap(n, '').join('\n')).join('\n'));
  return parts.join('\n\n');
}

/** Every `--flag` a list of commands mentions, in their usage or text. */
export function flagsOf(commands: Command[]): Set<string> {
  const found = new Set<string>();
  for (const c of commands)
    for (const m of [...c.usage, c.text].join(' ').matchAll(/--([a-z][a-z-]*)/g)) found.add(m[1]!);
  return found;
}

/** A command's anchor on the docs page: its words before the first argument (`agent-add`). */
export function commandSlug(c: Command): string {
  const words = c.usage[0].split(' ');
  const end = words.findIndex((w, i) => i > 0 && !/^[a-z]+$/.test(w));
  return words.slice(0, end < 0 ? undefined : end).join('-');
}
