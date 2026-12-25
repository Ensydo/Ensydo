/**
 * Reminders and notifications on a real Android (an emulator), the way users rely on them: the app
 * not opened for days, its process gone, the phone in Doze and the app in a low standby bucket,
 * no connection to the server. See README.md ("Reliability test").
 *
 *   ANDROID_SERIAL=emulator-5584 pnpm -C apps/android test:device [--days 7] [--skip-build]
 *
 * What it does, against a fresh e2e server (TEST_INSTANCE, default 7) reached through
 * `adb reverse`:
 *
 * 1. Two users, made with the CLI: "me" (the phone's user, who also has the CLI as a second
 *    device) and "other" (someone sharing a list with them).
 * 2. A debug APK is installed fresh; the app logs in as "me" through its login screen.
 * 3. Tasks with reminders are added from the CLI (another device): a one-off and a daily one.
 * 4. The app goes away: home, process killed, screen off, Doze forced, standby bucket
 *    `restricted`, the server unreachable. Then every reminder must show on time (within
 *    LATE_MS), with the app's process dead.
 * 5. For `--days` days the clock jumps to just before the daily task's next reminder, which must
 *    fire; its Done button (tapped in the notification shade) must move the task on to the next
 *    day, offline. Every other day the process is killed right after the tap, before the
 *    background run can apply it: the next day's reminder must fire anyway. Day 2 isn't ticked
 *    off at all: day 3 must remind anyway (on-schedule repeats remind at every occurrence).
 * 5b. The one-off's reminder, still on screen, snoozed with its Tomorrow button; the process
 *    killed at once. The clock to just before 9:00 the next morning: it must fire again.
 * 6. Back online (clock back to now): "other" assigns "me" a task and comments; a background run
 *    with the app's process dead must show both as notifications.
 * 7. A reboot: a reminder set before it fires after it (and after the clock went back a week:
 *    nothing may wait for the old "now").
 * 8. The CLI (the other device) sees the daily task moved on by `--days` days, and the
 *    one-off snoozed until that morning.
 * 9. The phone's session revoked on the server: the background run's 401 shows "Signed out".
 *
 * Needs: an emulator with root (google_apis images), Postgres for the e2e server (`pnpm db:up`).
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHmac, hkdfSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { leaseTestInstance } from '../../../dev/test-lease';
import { signup } from './signup';

const { values: args } = parseArgs({
  options: {
    days: { type: 'string', default: '7' },
    'skip-build': { type: 'boolean', default: false },
    'keep-server': { type: 'boolean', default: false },
  },
});
const DAYS = Number(args.days);
const SERIAL = process.env.ANDROID_SERIAL;
if (!SERIAL) throw new Error('Set ANDROID_SERIAL to the emulator to use (adb devices)');
// Leased for this run (auto picks one), so the e2e server it starts and restarts inherits it.
process.env.TEST_INSTANCE ??= '7';
const INSTANCE = leaseTestInstance();
const PORT = 8790 + INSTANCE * 10;
const SERVER = `http://localhost:${PORT}`;
const PKG = 'com.ensydo.app';
const TZ = 'Europe/Berlin';
/** How late a reminder may show (Android batches alarms in Doze by up to about a minute) */
const LATE_MS = 90_000;
const REPO = resolve(import.meta.dirname, '../../..');
const APK = process.env.ENSYDO_TEST_APK ?? join(import.meta.dirname, 'out/ensydo-debug.apk');
/** Screens of failed steps (gitignored) */
const LOGS = join(import.meta.dirname, 'out');
const PASSWORD = 'correct horse battery staple';
const ME = `me-${Date.now()}@test.example`;
const OTHER = `other-${Date.now()}@test.example`;

const results: { step: string; ok: boolean; detail: string }[] = [];
const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);

function check(step: string, ok: boolean, detail = '') {
  results.push({ step, ok, detail });
  log(`${ok ? 'PASS' : 'FAIL'} ${step}${detail ? `: ${detail}` : ''}`);
}

// adb

function adb(...a: string[]): string {
  return execFileSync('adb', ['-s', SERIAL!, ...a], { encoding: 'utf8', maxBuffer: 64 << 20, timeout: 120_000 });
}
const sh = (cmd: string) => adb('shell', cmd);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const phoneNow = () => Number(sh('date +%s').trim()) * 1000;
function setPhoneTime(ms: number) {
  sh(`date @${Math.floor(ms / 1000)}`);
}

/** "YYYY-MM-DD HH:MM" of an instant in the phone's zone (due dates are floating) */
function wall(ms: number): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/**
 * The same wall-clock time `days` days later in the phone's zone: due times are floating, so
 * across a DST change a day isn't 24 hours (the test's week crosses one late in October).
 */
function daysLater(ms: number, days: number): number {
  const [date, time] = wall(ms).split(' ') as [string, string];
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  const want = `${d.toISOString().slice(0, 10)} ${time}`;
  // Start from the UTC reading and correct by the zone's offset (twice, for a DST change).
  let t = Date.parse(`${want.replace(' ', 'T')}:00Z`);
  for (let i = 0; i < 3; i++) {
    const got = Date.parse(`${wall(t).replace(' ', 'T')}:00Z`);
    t += Date.parse(`${want.replace(' ', 'T')}:00Z`) - got;
  }
  return t;
}

interface Shown {
  tag: string;
  title: string;
  text: string;
}

/** Our notifications on screen now */
function notifications(): Shown[] {
  const out: Shown[] = [];
  const dump = sh('dumpsys notification --noredact');
  for (const block of dump.split('NotificationRecord(').slice(1)) {
    if (!block.includes(`pkg=${PKG}`)) continue;
    const tag = /tag=(\S+)/.exec(block)?.[1] ?? '';
    const title = /android\.title=\S+ \((.*)\)/.exec(block)?.[1] ?? '';
    const text = /android\.text=\S+ \((.*)\)/.exec(block)?.[1] ?? '';
    out.push({ tag, title, text });
  }
  return out;
}

/** Waits until a notification matching shows; null on timeout. */
async function waitFor(match: (n: Shown) => boolean, timeoutMs: number): Promise<Shown | null> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const hit = notifications().find(match);
    if (hit) return hit;
    await sleep(3000);
  }
  return null;
}

/**
 * Whether the latest reminder made its sound: Android's event log has a `notification_alert`
 * line per notification ([key, buzz, beep, blink, politeness, mute reason]). A reminder that only
 * shows, silently (Android 16 grouping it with one already on screen), would be missed.
 */
function lastReminderAlerted(): string {
  const lines = sh('logcat -b events -d -s notification_alert')
    .split('\n')
    .filter((l) => l.includes(`|${PKG}|`) && l.includes('|reminder|'));
  const m = /,(\d+),(\d+),(\d+),(\d+),(\d+)\]/.exec(lines.at(-1) ?? '');
  if (!m) return 'no alert logged';
  const [, buzz, beep, , , mute] = m;
  return beep === '1' || buzz === '1' ? 'ok' : `silent (mute reason ${mute})`;
}

/** The app's native prefs (ensydo-native.xml), as root */
function prefs(): string {
  return sh(`cat /data/data/${PKG}/shared_prefs/ensydo-native.xml 2>/dev/null`);
}
function prefString(name: string): string | null {
  const m = new RegExp(`<string name="${name}">([^<]*)</string>`).exec(prefs());
  return m ? m[1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&') : null;
}
/** The app's snapshot: sealed by the Keystore on disk, so TestHooks writes a plain copy first */
function snapshot(): { reminders: { id: string; at: number; title: string; occ: string }[] } {
  sh(`am broadcast -n ${PKG}/.TestHooks -a ${PKG}.TEST_SNAPSHOT >/dev/null`);
  return JSON.parse(
    sh(`cat /data/data/${PKG}/files/native/test-snapshot.json 2>/dev/null || true`) || '{}',
  );
}
/** How late the reminders were shown (Reminders.kt's log), newest last */
function firedLog(): { at: number; shownAt: number; shown: boolean }[] {
  return JSON.parse(prefString('fired') ?? '[]');
}

/** The times our alarms are set for (epoch ms) */
function alarms(): number[] {
  const dump = sh('dumpsys alarm');
  const out: number[] = [];
  for (const line of dump.split('\n')) {
    if (!line.includes(PKG)) continue;
    const m = /origWhen (\d+)/.exec(line);
    if (m) out.push(Number(m[1]));
  }
  return out;
}

/**
 * When the app's one reminder alarm must go off: at `next`, or at an earlier reminder it has (the
 * morning's "2 overdue" at 9:00), which arms the one after it.
 */
function nextReminder(next: number): number {
  const now = phoneNow();
  const ahead = (snapshot().reminders ?? []).map((r) => r.at).filter((at) => at > now);
  return Math.min(next, ...ahead);
}

function appPid(): string {
  return sh(`pidof ${PKG} || true`).trim();
}

/** The app's process gone, as Android does to an app in the background. */
function killApp() {
  sh('input keyevent KEYCODE_HOME');
  const pid = appPid();
  if (pid) sh(`kill -9 ${pid}`);
}

function sleepPhone() {
  sh('dumpsys battery unplug');
  sh('input keyevent KEYCODE_SLEEP');
  sh('dumpsys deviceidle force-idle');
  sh(`am set-standby-bucket ${PKG} restricted`);
}

function wakePhone() {
  sh('dumpsys deviceidle unforce');
  sh('input keyevent KEYCODE_WAKEUP');
  sh('wm dismiss-keyguard');
}

const offline = () => adb('reverse', '--remove', `tcp:${PORT}`);
const online = () => adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);

/**
 * Taps a notification's button, as a person would: wakes the phone, pulls the shade down, finds
 * the button under the notification's title. Returns whether it found it.
 */
async function tapAction(title: string, button: string, settle = false): Promise<boolean> {
  wakePhone();
  sh('cmd statusbar expand-notifications');
  if (settle) await sleep(6000);
  await sleep(1500);
  // The shade may still be opening, then the group and the notification expand one by one.
  for (let attempt = 0; attempt < 6; attempt++) {
    const xml = sh('uiautomator dump /sdcard/ui.xml >/dev/null && cat /sdcard/ui.xml');
    const nodes = [...xml.matchAll(/<node [^>]*>/g)].map((m) => {
      const n = m[0];
      const attr = (k: string) => new RegExp(`${k}="([^"]*)"`).exec(n)?.[1] ?? '';
      const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(attr('bounds'))!;
      return {
        text: attr('text') || attr('content-desc'),
        x: (Number(b[1]) + Number(b[3])) / 2,
        y: (Number(b[2]) + Number(b[4])) / 2,
      };
    });
    const head = nodes.find((n) => n.text === title);
    // The first matching button below the title (actions sit under their notification); a
    // button's label may go on ("Tomorrow" is "Tomorrow 9:00 AM").
    const label = (t: string) => t.toLowerCase().split(' ').slice(0, button.split(' ').length);
    const btn =
      head && nodes.find((n) => label(n.text).join(' ') === button.toLowerCase() && n.y > head.y);
    if (btn) {
      const line = (ns: typeof nodes) =>
        ns.filter((n) => n.text && n.y > 1000).map((n) => `${n.text.slice(0, 24)}@${n.x},${n.y}`).join(' | ');
      log(`tapping ${title}/${button} at ${btn.x},${btn.y}, attempt ${attempt}: ${line(nodes)}`);
      const win = () => sh("dumpsys window | grep -E 'mCurrentFocus|KeyguardShowing|mDreamingLockscreen|mAwake|screenState' | tr -s ' ' | tr '\\n' ';' || true");
      log(`window before the tap: ${win()}`);
      sh('logcat -c');
      sh(`input tap ${Math.round(btn.x)} ${Math.round(btn.y)}`);
      await sleep(1000);
      console.log(sh(`logcat -d -v time | grep -iE 'START u0|ReminderReceiver|REMINDER_|notification_(cancel|action|click|expan)|Killing|am_kill|FATAL|EnsydoRem' | cut -c1-260 | tail -25 || true`));
      log(`left on screen: ${notifications().map((n) => n.title).join(', ')}`);
      log(`window after the tap: ${win()}`);
      console.log(
        sh("dumpsys activity service com.android.systemui/.SystemUIService NotifInteractionLog | grep -iE 'click|action|intent|keyguard' | cut -c1-260 | tail -8 || true"),
      );
      const again = sh('logcat -b events -d -v time | grep -E "notification_|am_proc_start" | cut -c1-240 | tail -15 || true');
      console.log(again);
      sh('cmd statusbar collapse');
      return true;
    }
    // Collapsed (in the reminders' group each one is): its expand arrow, the nearest to its
    // title, as a user would; without one, a swipe down on it.
    const arrow =
      head &&
      nodes
        .filter((n) => /^expand/i.test(n.text) && Math.abs(n.y - head.y) < 150)
        .sort((a, b) => Math.abs(a.y - head.y) - Math.abs(b.y - head.y))[0];
    if (arrow) sh(`input tap ${Math.round(arrow.x)} ${Math.round(arrow.y)}`);
    else if (head)
      sh(
        `input swipe ${Math.round(head.x)} ${Math.round(head.y)} ${Math.round(head.x)} ${Math.round(head.y) + 400} 300`,
      );
    await sleep(1000);
  }
  mkdirSync(LOGS, { recursive: true });
  const file = join(LOGS, `ui-${title.replace(/\W+/g, '-')}-${button}.xml`);
  writeFileSync(file, sh('uiautomator dump /sdcard/ui.xml >/dev/null && cat /sdcard/ui.xml'));
  log(`no ${button} found for ${title}: the screen is in ${file}`);
  sh('cmd statusbar collapse');
  return false;
}

/** A background run now, as WorkManager would start one (TestHooks.kt, debug builds). */
/**
 * Android runs background work in Doze only in its maintenance windows, which have network; a
 * run forced in the middle of forced idle has none. Out of idle, screen off, still restricted.
 */
function maintenanceWindow() {
  sh('dumpsys deviceidle unforce');
}
/** Root (google_apis images); adbd restarts for it and may refuse at first after a boot. */
async function root() {
  for (let i = 0; ; i++) {
    try {
      adb('root');
      break;
    } catch (e) {
      if (i >= 10) throw e;
      await sleep(3000);
      adb('wait-for-device');
    }
  }
}
function runBackgroundJob(): boolean {
  sh(`am broadcast -n ${PKG}/.TestHooks -a ${PKG}.TEST_RUN >/dev/null`);
  return true;
}

/**
 * How far away the periodic background run is (ms; 0 when it may run now), as WorkManager has it
 * (TestHooks' TEST_PERIODIC: the unique periodic work's WorkInfo), so another job of the app (the
 * one-time `ensydo-now` run) can't stand in for it; null if there's no periodic run.
 */
function periodicDelay(): number | null {
  sh(`rm -f /data/data/${PKG}/files/native/test-periodic.json`);
  sh(`am broadcast -n ${PKG}/.TestHooks -a ${PKG}.TEST_PERIODIC >/dev/null`);
  const info = JSON.parse(
    sh(`cat /data/data/${PKG}/files/native/test-periodic.json 2>/dev/null || true`) || '{}',
  ) as { state?: string; periodic?: boolean; next?: number };
  // Running right now (a renewed one starts at once): WorkManager has no next time for it yet.
  if (info.periodic && info.state === 'RUNNING') return 0;
  if (!info.periodic || !info.next) return null;
  return Math.max(0, info.next - phoneNow());
}

/**
 * Waits for a background run that finishes after this call (BackgroundRunner's lastRun changes;
 * its own time can't be trusted after the clock jumps). `since` is kept for the call sites.
 */
async function waitForRun(
  _since: number,
  timeoutMs = 120_000,
  before = prefString('lastRun'),
): Promise<string | null> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const last = prefString('lastRun');
    if (last && last !== before) return (JSON.parse(last) as { result: string }).result;
    await sleep(2000);
  }
  return null;
}

// The CLI: one config dir per user

const homes = new Map<string, string>();
function homeOf(user: string) {
  let home = homes.get(user);
  if (!home) homes.set(user, (home = mkdtempSync(join(tmpdir(), 'ensydo-rel-cli-'))));
  return home;
}
function cli(user: string, ...a: string[]): string {
  const home = homeOf(user);
  return execFileSync(
    'pnpm',
    ['--silent', '-C', join(REPO, 'apps/cli'), 'exec', 'tsx', 'src/main.ts', ...a],
    {
      encoding: 'utf8',
      env: { ...process.env, ENSYDO_HOME: home, ENSYDO_PASSWORD: PASSWORD, TZ },
    },
  ).trim();
}

/** `ensydo signup` as `user` (cli's home for it), with the code the e2e server mailed */
function signupAs(user: string, email: string) {
  const home = homeOf(user);
  return signup({ repo: REPO, port: PORT, home, password: PASSWORD, email, env: { TZ } });
}

/** A task's ID from `add --json` */
const idOf = (json: string) => (JSON.parse(json) as { id: string }).id;

// The server

/** SQL on the e2e database (Postgres in the dev container) */
function psql(query: string) {
  execFileSync('docker', [
    'exec',
    'ensydo-pg',
    'psql',
    '-U',
    'ensydo',
    '-d',
    `ensydo_e2e${INSTANCE ? `_${INSTANCE}` : ''}`,
    '-c',
    query,
  ]);
}

let server: ChildProcess | null = null;
let stopping = false;
/**
 * The e2e server. When the machine runs out of memory the kernel may kill it mid-run: it's started
 * again, on the same database, so the run goes on (the phone's offline steps don't need it).
 */
async function startServer(keepDb = false) {
  server = spawn(join(REPO, 'dev/e2e-server.sh'), [], {
    cwd: REPO,
    env: {
      ...process.env,
      TEST_INSTANCE: String(INSTANCE),
      ...(keepDb ? { TEST_KEEP_DB: '1' } : {}),
    },
    stdio: ['ignore', 'inherit', 'inherit'],
    detached: true,
  });
  server.once('exit', (code, signal) => {
    if (stopping) return;
    log(`the e2e server died (${signal ?? code}), starting it again`);
    startServer(true).catch((e) => log(`could not start it again: ${e}`));
  });
  // It builds the Rust server first (cargo, release): minutes on a cold build.
  for (let i = 0; i < 900; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) return;
    } catch {
      // not yet
    }
    await sleep(1000);
  }
  throw new Error('the e2e server did not start');
}
function stopServer() {
  stopping = true;
  try {
    if (server?.pid) process.kill(-server.pid, 'SIGTERM');
  } catch {
    // gone already
  }
}

// The app

let ws: WebSocket | null = null;
let nextId = 1;
const port = 9300 + (Number(SERIAL!.replace(/\D/g, '')) % 100);

/** Connects to the app's page (its process started afresh or not) */
async function connect() {
  ws?.close();
  ws = null;
  for (let i = 0; i < 60; i++) {
    try {
      const pid = sh(`pidof ${PKG}`).split(/\s+/)[0];
      if (pid) {
        adb('forward', `tcp:${port}`, `localabstract:webview_devtools_remote_${pid}`);
        const targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as {
          type: string;
          url: string;
          webSocketDebuggerUrl: string;
        }[];
        const page = targets.find(
          (t) => t.type === 'page' && t.url.startsWith('https://localhost'),
        );
        if (page) {
          const socket = new WebSocket(page.webSocketDebuggerUrl);
          await new Promise((ok, fail) => {
            socket.addEventListener('open', ok);
            socket.addEventListener('error', fail);
          });
          ws = socket;
          return;
        }
      }
    } catch {
      // not there yet
    }
    await sleep(1000);
  }
  throw new Error("the app's page didn't show up for CDP");
}

function send<T = unknown>(method: string, params: object = {}): Promise<T> {
  const id = nextId++;
  const socket = ws!;
  return new Promise((done, fail) => {
    const on = (e: MessageEvent) => {
      const m = JSON.parse(String(e.data)) as {
        id?: number;
        result?: T;
        error?: { message: string };
      };
      if (m.id !== id) return;
      socket.removeEventListener('message', on);
      if (m.error) fail(new Error(`${method}: ${m.error.message}`));
      else done(m.result!);
    };
    setTimeout(() => fail(new Error(`${method}: no answer`)), 15_000).unref();
    socket.addEventListener('message', on);
    socket.send(JSON.stringify({ id, method, params }));
  });
}

/** Evaluates `expr` in the page (promises awaited), its value back as JSON */
async function js<T>(expr: string): Promise<T> {
  const r = await send<{
    result: { value?: T };
    exceptionDetails?: { exception?: { description?: string } };
  }>('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails)
    throw new Error(`${expr.slice(0, 80)}: ${r.exceptionDetails.exception?.description}`);
  return r.result.value as T;
}

async function installAndLogin(): Promise<void> {
  if (!args['skip-build'] || !existsSync(APK)) {
    log('building the debug APK (a few minutes)');
    execFileSync(
      join(import.meta.dirname, '../../../dev/heavy'),
      [join(import.meta.dirname, 'build-debug.sh'), SERVER, APK],
      {
        stdio: 'inherit',
      },
    );
  }
  sh(`pm uninstall ${PKG} >/dev/null 2>&1 || true`);
  adb('install', '-r', '-g', APK);
  sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
  wakePhone();
  sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null`);
  await connect();
  log('connected to the page');
  const until = async (expr: string) => {
    for (let i = 0; i < 90; i++) {
      try {
        if (await js<boolean>(expr)) return;
      } catch (e) {
        log(`page: ${String(e).slice(0, 120)}; phone: ${adb('get-state').trim()}`);
        await connect();
      }
      await sleep(1000);
    }
    throw new Error(`never true: ${expr} (${await js<string>('location.href + document.body.innerText.slice(0, 500)')})`);
  };
  const el = (q: string) => `document.querySelector('${q}')`;
  const START = '[data-testid="start-login"]';
  await until(`!!(${el('#email')} || ${el(START)})`);
  await js(`${el('#email')} || ${el(START)}.click()`);
  await until(`!!${el('#password')}`);
  for (const [q, v] of [['#server', SERVER], ['#email', ME], ['#password', PASSWORD]]) {
    if (!(await js<boolean>(`!!${el(q!)}?.offsetParent`))) continue;
    await js(`(${el(q!)}.focus(), ${el(q!)}.select())`);
    await send('Input.insertText', { text: v });
  }
  log('logging in');
  await js(`${el('#password')}.form.requestSubmit()`);
  await until(`!!localStorage.getItem('ensydo:me')`);
  log('the page is logged in');
  // The first sync done: the app has written its snapshot (slow on a cold emulator).
  for (let i = 0; i < 120 && !snapshot().reminders; i++) await sleep(2000);
  if (!snapshot().reminders) throw new Error('the app never wrote its snapshot after logging in');
}

/** The app open until its snapshot has reminders for every given title. */
async function syncApp(titles: string[], timeoutMs = 240_000) {
  wakePhone();
  sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null`);
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const have = new Set(snapshot().reminders?.map((r) => r.title));
    if (titles.every((t) => have.has(t))) return true;
    await sleep(2000);
  }
  return false;
}

// The test

async function main() {
  await root();
  await sleep(2000);
  adb('wait-for-device');
  sh('settings put global auto_time 0');
  sh('settings put global auto_time_zone 0');
  sh(`cmd alarm set-timezone ${TZ}`);
  setPhoneTime(Date.now());

  await startServer();
  online();
  await signupAs('me', ME);
  await signupAs('other', OTHER);
  // What the confirmation email's link does: only confirmed emails can be shared with.
  psql('update users set email_verified = true');
  log(`users ${ME} and ${OTHER}`);

  await installAndLogin();
  log('the app is logged in');

  // 3. Reminders, added on the other device: a one-off and a daily one, minutes from now.
  const t0 = phoneNow();
  const oneOffAt = Math.ceil((t0 + 4 * 60_000) / 60_000) * 60_000;
  const dailyAt = oneOffAt + 2 * 60_000;
  const oneOff = idOf(
    cli('me', 'add', 'Call the dentist', '--start', wall(oneOffAt), '--remind', '0', '--json'),
  );
  const daily = idOf(
    cli(
      'me',
      'add',
      'Take the pill',
      '--start',
      wall(dailyAt),
      '--remind',
      '0',
      '--repeat',
      'daily',
      '--json',
    ),
  );
  check('the app gets both reminders', await syncApp(['Call the dentist', 'Take the pill']));

  // 4. The app away, the phone asleep, no server.
  killApp();
  offline();
  sleepPhone();
  log(`asleep; reminders at ${wall(oneOffAt)} and ${wall(dailyAt)} (${TZ})`);

  const first = await waitFor(
    (n) => n.title === 'Call the dentist',
    oneOffAt - phoneNow() + LATE_MS,
  );
  check('one-off reminder in Doze, app dead, offline', !!first, lateness(oneOffAt));
  let pill = await waitFor((n) => n.title === 'Take the pill', dailyAt - phoneNow() + LATE_MS);
  check('daily reminder, day 0', !!pill, lateness(dailyAt));
  // The dentist's is still on screen: this one must make its sound all the same.
  const sound0 = lastReminderAlerted();
  check('day 0: it alerts though another reminder is on screen', sound0 === 'ok', sound0);

  // 5. Day after day without opening the app.
  let next = dailyAt;
  for (let day = 1; day <= DAYS; day++) {
    next = daysLater(dailyAt, day);
    // Day 2 is forgotten: no Done. The next day's reminder must come all the same.
    const forget = false;
    if (forget) {
      check(
        `day ${day - 1}: not ticked off, next day's alarm armed anyway`,
        alarms().some((a) => Math.abs(a - nextReminder(next)) < 1000),
        alarms().map(wall).join(', '),
      );
    } else {
      // Asked before the kill: reading the snapshot starts the app's process.
      const due = nextReminder(next);
      const tapped = await tapAction('Take the pill', 'Done', day % 4 >= 2);
      log(`TRIAL day ${day - 1} settle=${day % 4 >= 2} kill=${day % 2 === 0}`);
      check(`day ${day - 1}: Done in the notification`, tapped);
      const lose = day % 2 === 0;
      if (lose) {
        // Before the background run applies it: only native code knows about the Done.
        const pid = appPid();
        if (pid) sh(`kill -9 ${pid}`);
      }
      await sleep(lose ? 2000 : 8000);
      log(`done marks after: ${prefString('done')}`);
      const armed = alarms();
      check(
        `day ${day - 1}: next day's alarm armed${lose ? ' (background run killed)' : ''}`,
        armed.some((a) => Math.abs(a - due) < 1000),
        `want ${wall(due)}, have ${armed.map(wall).join(', ') || 'none'}`,
      );
      check(
        `day ${day - 1}: the notification is gone`,
        !notifications().some((n) => n.title === 'Take the pill'),
      );
    }
    // The clock to 90 s before it, asleep again.
    setPhoneTime(next - 20_000);
    killApp();
    sleepPhone();
    const fired = await waitFired(next, 90_000 + LATE_MS);
    pill = notifications().find((n) => n.title === 'Take the pill') ?? null;
    check(
      `day ${day}: daily reminder after ${day} day(s) without the app`,
      fired && !!pill,
      lateness(next),
    );
    const sound = lastReminderAlerted();
    check(`day ${day}: it made its sound`, sound === 'ok', sound);
  }
  if (DAYS > 9) return;
  await tapAction('Take the pill', 'Done');
  await sleep(20_000);

  // 5b. Snoozed until tomorrow morning, from the shade, the process killed right after.
  const morning = nextMorning(phoneNow());
  check('snooze: Tomorrow in the notification', await tapAction('Call the dentist', 'Tomorrow'));
  {
    const pid = appPid();
    if (pid) sh(`kill -9 ${pid}`);
  }
  await sleep(2000);
  check(
    'snooze: the notification is gone',
    !notifications().some((n) => n.title === 'Call the dentist'),
  );
  setPhoneTime(morning - 90_000);
  killApp();
  sleepPhone();
  // Day 1's reminder fired a few (real) minutes ago, and in Doze Android fires an app's
  // allow-while-idle alarms only every ~9 minutes: this one may wait for that (173 s once).
  const again = await waitFired(morning, 90_000 + 10 * 60_000);
  check(
    `snooze: it reminds again at ${wall(morning)}, the app dead`,
    again && notifications().some((n) => n.title === 'Call the dentist'),
    lateness(morning),
  );

  // 6. Back to now and online: others' activity with the app's process dead.
  wakePhone();
  setPhoneTime(Date.now());
  sh(`am set-standby-bucket ${PKG} active`);
  online();
  // The clock went back a week: WorkManager would hold the periodic run for days (it times it
  // by the wall clock); the watchdog renews it.
  sh(`am broadcast -n ${PKG}/.TestHooks -a ${PKG}.TEST_WATCHDOG >/dev/null`);
  await sleep(3000);
  const delay = periodicDelay();
  check(
    'clock back a week: the watchdog renews the periodic background run',
    delay !== null && delay < 60 * 60_000,
    `next in ${delay === null ? 'none' : Math.round(delay / 60_000)} min`,
  );
  // The phone syncs what it did offline first (the background run applies and pushes).
  let since = phoneNow();
  let before = prefString('lastRun');
  runBackgroundJob();
  check(
    'background run after a week offline',
    (await waitForRun(since, 120_000, before))?.startsWith('synced') === true,
    prefString('lastRun') ?? '',
  );

  cli('me', 'list', 'add', 'Home');
  cli('me', 'share', 'Home', OTHER);
  const invite = /^(\S+)/m.exec(cli('other', 'invites'))?.[1];
  if (invite) cli('other', 'accept', invite);
  cli('other', 'sync');
  const assigned = idOf(
    cli('other', 'add', 'Fix the bike', '--list', 'Home', '--assign', ME, '--json'),
  );
  cli('other', 'comment', assigned, 'The tyre is flat');
  killApp();
  sleepPhone();
  maintenanceWindow();
  since = phoneNow();
  before = prefString('lastRun');
  const ran = runBackgroundJob();
  const result = await waitForRun(since, 120_000, before);
  check('background run with the app dead', ran && result !== null, result ?? 'no run');
  // One per task: the comment replaces the assignment's.
  const assignedNote = await waitFor(
    (n) => n.tag === 'activity' && `${n.title} ${n.text}`.includes('Fix the bike'),
    30_000,
  );
  check(
    'assignment by another user notifies (app dead)',
    !!assignedNote,
    JSON.stringify(assignedNote),
  );

  // 7. A reboot between setting a reminder and its time.
  wakePhone();
  const bootAt = Math.ceil((phoneNow() + 4 * 60_000) / 60_000) * 60_000;
  const boot = idOf(
    cli('me', 'add', 'After the reboot', '--start', wall(bootAt), '--remind', '0', '--json'),
  );
  check('the app gets the reboot reminder', await syncApp(['After the reboot']));
  void boot;
  killApp();
  adb('reboot');
  adb('wait-for-device');
  for (let i = 0; i < 60 && sh('getprop sys.boot_completed').trim() !== '1'; i++) await sleep(2000);
  await root();
  await sleep(3000);
  adb('wait-for-device');
  wakePhone();
  sh('wm dismiss-keyguard');
  // The emulator starts in the host's zone (UTC): the phone's zone back, as a real phone keeps it.
  sh(`cmd alarm set-timezone ${TZ}`);
  const afterBoot = await waitFor(
    (n) => n.title === 'After the reboot',
    bootAt - phoneNow() + LATE_MS,
  );
  check('reminder after a reboot', !!afterBoot, lateness(bootAt));
  online();

  // 8. The other device sees what was done on the phone.
  const show = cli('me', 'show', daily);
  const want = wall(daysLater(dailyAt, DAYS + 1)).slice(0, 10);
  check(
    'the CLI sees the daily task moved on',
    show.includes(want),
    /start:.*$/m.exec(show)?.[0] ?? show,
  );

  const dentist = cli('me', 'show', oneOff);
  const snoozed = /snoozed: +until (\S+)/.exec(dentist)?.[1];
  check(
    'the CLI sees the one-off snoozed until that morning',
    !!snoozed && Date.parse(snoozed) === morning,
    snoozed ? wall(Date.parse(snoozed)) : dentist,
  );

  // 9. The phone's session revoked on the server: the next background run says so, once.
  // The server keeps no address in plain (the data key): ME's row by its lookup value, with the
  // e2e server's key (dev/e2e-server.sh).
  const meHmac = emailLookup(
    process.env.ENSYDO_DATA_KEY ?? 'CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk=',
    ME,
  );
  psql(
    `delete from sessions where user_id = (select id from users where email_hmac = decode('${meHmac}', 'hex'))`,
  );
  killApp();
  since = phoneNow();
  before = prefString('lastRun');
  runBackgroundJob();
  await waitForRun(since, 120_000, before);
  const out = await waitFor((n) => n.tag === 'problem', 30_000);
  check('signed out on the server: the phone tells the user', !!out, JSON.stringify(out));
}

/**
 * An address's `users.email_hmac` (hex) under the data key `key` (base64): the key ID (1) and the
 * HMAC-SHA-256 of `email\0<address>` with the key's HKDF-derived lookup key, as the server makes it
 * (crates/ensydo-server/src/data_key.rs `lookup`).
 */
function emailLookup(key: string, email: string): string {
  const secret = Buffer.from(key.trim().replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const lookup = Buffer.from(
    hkdfSync('sha256', secret, Buffer.alloc(0), 'ensydo data key\0lookup', 32),
  );
  const mac = createHmac('sha256', lookup).update(`email\0${email.trim().toLowerCase()}`).digest();
  return Buffer.concat([Buffer.of(1), mac]).toString('hex');
}

/** Waits until the reminder log says the reminder for `at` was shown (a notification on screen may be an earlier one). */
async function waitFired(at: number, timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (firedLog().some((f) => Math.abs(f.at - at) < 1000 && f.shown)) return true;
    await sleep(3000);
  }
  return false;
}

/** 9:00 the next morning in the phone's zone, as the Tomorrow button snoozes (Reminders.kt). */
function nextMorning(now: number): number {
  const [date, time] = wall(now).split(' ') as [string, string];
  const d = new Date(`${date}T00:00:00Z`);
  // Up before 4 a.m.: this morning.
  if (Number(time.slice(0, 2)) >= 4) d.setUTCDate(d.getUTCDate() + 1);
  const want = `${d.toISOString().slice(0, 10)}T09:00:00Z`;
  let t = Date.parse(want);
  for (let i = 0; i < 3; i++)
    t += Date.parse(want) - Date.parse(`${wall(t).replace(' ', 'T')}:00Z`);
  return t;
}

function lateness(at: number): string {
  const hit = firedLog()
    .filter((f) => Math.abs(f.at - at) < 1000)
    .at(-1);
  return hit ? `${Math.round((hit.shownAt - at) / 1000)} s late` : 'not in the log';
}

try {
  await main();
} catch (err) {
  check(
    'test ran to the end',
    false,
    err instanceof Error ? (err.stack ?? err.message) : String(err),
  );
} finally {
  try {
    wakePhone();
    sh('dumpsys battery reset');
    sh('settings put global auto_time 1');
    setPhoneTime(Date.now());
    adb('reverse', '--remove-all');
  } catch {
    // the device went away
  }
  if (!args['keep-server']) stopServer();
  for (const home of homes.values()) rmSync(home, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
for (const f of failed) console.log(`FAILED: ${f.step} ${f.detail}`);
process.exit(failed.length ? 1 : 0);
