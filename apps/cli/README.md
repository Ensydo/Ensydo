# Ensydo CLI

The Ensydo app from the command line, end-to-end encrypted like the app: it syncs the same encrypted records and decrypts them locally. Made for agents, which get an account of their own and share lists with people ([decisions](../../docs/decisions.md), [architecture](../../docs/architecture/cli.md)).

## Install

Needs Node 24 (`node:sqlite`).

```sh
pnpm install && pnpm --filter @ensydo/cli build
install -m 755 apps/cli/dist/ensydo.mjs ~/.local/bin/ensydo
```

## Log in

With the account's email and password. The password comes from `ENSYDO_PASSWORD`, stdin, or a prompt.

```sh
ensydo signup https://app.ensydo.com agent@example.com   # if sign-up is open; or: login
```

**Agents** don't need an account: make one in the app (Settings → External access) or with `ensydo agent add <name>`, and pair the agent's machine with the code it shows: `ensydo login https://app.ensydo.com --agent <code>`. It then sees only the lists its owner adds it to, and joins them by itself.

The first login of a new account creates its keys and prints the recovery key (also saved as `recovery-key`). Everything lives in `~/.config/ensydo/` (`ENSYDO_HOME` to change it): `session.json` (server, account, session token), `ensydo.db` (the local copy, decrypted) and the lock. The session appears under Devices in the app; ending it there locks the CLI out.

## Use

```sh
ensydo ls                                  # open tasks in all lists
ensydo ls Agents --section ops --json
ensydo add "Deploy the stack" --list Agents --section ops --tag ops --priority high --start tomorrow
ensydo add "Standup notes" --start "next friday 9am" --repeat "every weekday"
ensydo show 1a2b                           # a task by the start of its ID
ensydo edit 1a2b --append "Waiting for the PR review"
ensydo done 1a2b
ensydo edit 1a2b --assign ann@example.com   # members of a shared list; me, none
ensydo ls --mine                           # assigned to this account
ensydo share Agents ann@example.com    # invite someone (they accept in the app)
ensydo share Agents claude                 # or one of your agents, by name
ensydo share Routine ann@example.com --watch   # she can only read it
ensydo members Agents                # who is in it, and their roles
ensydo role Agents ann@example.com watch   # the owner: only read, or `edit` again
ensydo invites && ensydo accept 9f8e         # lists shared with this account
```

Sections: `ensydo section add Agents Backlog --before Todo`, `ensydo section rename …`, `ensydo section rm …`.

Areas: every list is in an area (Personal, Work, …), an area holds lists and no tasks, as in the app. `ensydo lists` groups the lists by area (headings once there's more than one), `ensydo lists --area Work` and `ensydo ls --area Work` show one area, `ensydo area add Work` makes one and `ensydo list add Q4 --area Work` puts a new list in it (in a shared area: shared with its members). `--list` never names an area: a list and an area of the same name aren't ambiguous, and where two lists share a name, `--list "Work › Plans"` (or `Work/Plans`, or `--list Plans --area Work`) tells them apart; `ensydo add … --area Work` alone uses the area's first list. `ensydo share`, `unshare` and `owner` take an area too (its lists come along).

`ensydo help` lists everything. Commands wait for each other (one at a time per `ENSYDO_HOME`), so parallel agent sessions can share one account.

Dates and repeats: `--start`, `--due` and `--deadline` take `YYYY-MM-DD[ HH:MM]`, `today`, `tomorrow`, or anything the app's date field reads ("tomorrow 5pm", "next friday", "fri 15:00", "in 3 days", "dec 24"); `none` clears. `--repeat` takes `daily`, `weekly`, `monthly`, `yearly`, `every <n> days|weeks|months|years`, `monthly on the last day`, or the app's phrases ("every weekday", "every mon, thu"); a time belongs in `--start`, not in `--repeat`. The words are English; with `ENSYDO_LANG=de` (or a `LANG` starting with `de`) German ones ("morgen 9 Uhr", "jeden Montag", "alle 2 Wochen") work too. `ensydo show` prints the whole rule (days, after completion, paused, how many times left, until).

Find tasks by text: `ensydo ls --search "invoice"` (titles, descriptions, checklists, tags and comments; with `--all` the done ones too).

For scripts and agents: a command checks all its IDs and flags before it changes anything, so a failed one (exit 1) changed nothing. If the change was saved here but the sync after it failed, it exits 0 with `ensydo: Saved here, not synced yet …` on stderr; the next command sends it, so don't repeat the command. `ensydo file` doesn't replace an existing file without `--force`. `ensydo logout` deletes the local data, the recovery key file included, but not while changes made here haven't reached the server: it syncs once, and if some are still here (the server down, a list whose owner's plan doesn't sync) it stops with `N changes not synced yet …`; `--force` drops them. A `ensydo login` as another account or on another server checks the same, then deletes the previous account's local data and recovery key file (same account: the changes stay and go with the next sync). Errors are one line; `ENSYDO_DEBUG=1` adds the stack trace.

Text others wrote (titles, names, comments, the list name of an invitation) can't steer the terminal: control characters are printed as `�`, and line breaks in a title, name, tag or file name as `↵`, so it can't make rows of its own in `ls`. `--json` has the text as it was written (DEL and C1 controls as `\u` escapes, which parse the same).

## Data check (the Rust core)

`ensydo data-check` checks that the Rust core, which will replace the TypeScript one, reads your account exactly as the current one does. Only you hold your keys, so you run it on your own account. The release build of the CLI itself runs on the Rust core (what isn't ported yet stays TypeScript); `data-check` compares it against the TypeScript one:

```sh
curl -fsSL -o ~/.local/bin/ensydo https://github.com/Ensydo/Ensydo/releases/latest/download/ensydo.mjs && chmod +x ~/.local/bin/ensydo
ensydo login https://app.ensydo.com you@example.com   # if this machine isn't logged in yet
ensydo data-check
```

It pulls the whole account into memory and decrypts every record (your own lists, shared lists, comments, history, keys, attachments' details), the invitations waiting for you and this device's copy of your key, with both cores, and compares the results. It only reads: nothing changes on the server or in the local copy. A large account takes a minute.

What it prints holds counts and record IDs, never what a record says: it's safe to send on. It exits 0 when everything was read the same (`Failures: 0`), 1 otherwise, with each difference's record ID and the field names involved. Records the current app can't read either (from a newer app, or without a key on this device) are listed apart and aren't failures.

## MCP server

`ensydo mcp` serves the same commands as an [MCP](https://modelcontextprotocol.io) server on stdin/stdout, so Claude and other assistants on this machine can read and edit the lists of this login. It uses the session `ensydo login` saved (an agent's pairing or an API key, both work), decrypts here like every other command, and sends nothing anywhere but the server. Log in once in a terminal first; a later `ensydo login` or `logout` applies to the next tool call, no restart needed.

```sh
claude mcp add ensydo -- ensydo mcp                      # Claude Code, this project
claude mcp add --scope user ensydo -- ensydo mcp         # Claude Code, every project
claude mcp add -e ENSYDO_HOME="$HOME/.config/ensydo-work" ensydo -- ensydo mcp   # another login
```

Claude Desktop: Settings → Developer → Edit Config, then in `claude_desktop_config.json` (use the full path to `ensydo` if Claude Desktop doesn't find it: `which ensydo`), and restart Claude Desktop:

```json
{ "mcpServers": { "ensydo": { "command": "ensydo", "args": ["mcp"] } } }
```

Other MCP clients (Cursor, VS Code, LM Studio, …) take the same: the command `ensydo` with the argument `mcp`, over stdio.

What an AI app changes or comments through `ensydo mcp` shows in the app's activity as "via AI app", next to the name of the login it uses (yours with an API key, the agent's with a pairing). There's no undo for it beyond what the app has for any change: reopen, move back, edit again.

Tools: `list_lists` (grouped by area; area), `list_tasks` (list, area, status open/done/wontdo/all, section, tags, assignee), `search_tasks`, `show_task`, `add_task`, `edit_task`, `move_task` (section, list, area, top/bottom), `complete_task` and `reopen_task` (by IDs, no wildcards), `comment_task`, `recent_activity`. Each call is one `ensydo` command (one at a time, sharing the lock with commands typed in a terminal) and answers with what it would print. There's nothing that deletes or shares lists: for that, use the CLI or the app. Try it with `npx @modelcontextprotocol/inspector ensydo mcp`.
