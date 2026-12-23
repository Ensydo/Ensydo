// THROWAWAY (cloud/web-old-browser-emulator): the page a WebView without CSS round() gets.
import { execFileSync } from 'node:child_process';
const PKG = 'com.ensydo.app';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (c) => execFileSync('adb', ['shell', c], { maxBuffer: 64 << 20 }).toString().trim();
let bad = 0;
const check = (what, ok, detail = '') => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail !== '' ? ` (${detail})` : ''}`); };
const until = async (f, ms = 60000) => { const end = Date.now() + ms; let v; do { v = await f().catch(() => false); if (v) return v; await sleep(300); } while (Date.now() < end); return v; };
const front = () => sh('dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity" | head -1').includes(PKG);
const shot = (name) => console.log(`SHOT ${name} ${execFileSync('bash', ['-c', 'adb exec-out screencap -p | python3 -c "import sys,base64;sys.stdout.write(base64.b64encode(sys.stdin.buffer.read()).decode())"'], { maxBuffer: 64 << 20 })}`);
// Straight over the DevTools protocol: Playwright waits for a `load` the stopped page never sends.
const open = async () => {
  sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1`);
  const target = await until(async () => {
    const pid = sh(`pidof ${PKG}`);
    execFileSync('adb', ['forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`]);
    return (await (await fetch('http://127.0.0.1:9333/json', { signal: AbortSignal.timeout(3000) })).json()).find((t) => t.type === 'page');
  }, 90000);
  if (!target) throw new Error('no WebView to talk to');
  console.log('note target', target.url, target.title);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('ws')); });
  let id = 0; const wait = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); wait.get(d.id)?.(d); };
  const evaluate = async (f) => {
    const n = ++id;
    const d = await new Promise((r, j) => {
      wait.set(n, r); setTimeout(() => j(new Error('no answer')), 8000);
      ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression: `(${f})()`, awaitPromise: true, returnByValue: true } }));
    });
    if (d.result?.exceptionDetails) throw new Error(d.result.exceptionDetails.exception?.description ?? 'threw');
    return d.result?.result?.value;
  };
  return { evaluate };
};
const heading = (page) => page.evaluate(() => [...document.querySelectorAll('h1')].find((h) => h.offsetParent)?.textContent);
const TITLE = 'Please update Android System WebView';
process.on('unhandledRejection', (e) => { console.log('FAIL', e); process.exit(1); });
sh('input keyevent KEYCODE_WAKEUP'); sh('wm dismiss-keyguard'); await sleep(4000);
let page = await open().catch(async (e) => { shot('stuck'); throw e; });
console.log(`--- Android ${sh('getprop ro.build.version.release')}, ${await page.evaluate(() => navigator.userAgent.match(/Chrome\/\d+/)?.[0])}`);
check('the update page shows', await until(async () => (await heading(page)) === TITLE), await heading(page).catch(String));
await sleep(7000); shot('page');
check('nothing stored', (await page.evaluate(async () => (await indexedDB.databases()).length + localStorage.length)) === 0);
check('at the start address', (await page.evaluate(() => location.pathname)) === '/');
sh('input keyevent KEYCODE_BACK'); check('Back leaves the app', await until(async () => !front(), 10000));
shot('home'); sh(`am force-stop ${PKG}`); await sleep(1500);
page = await open();
await until(async () => (await heading(page)) === TITLE);
await page.evaluate(() => [...document.querySelectorAll('a.open')].find((a) => a.offsetParent).click());
const app = await until(() => page.evaluate(() => !document.querySelector('a.open') && document.querySelectorAll('button').length > 0 && !document.getElementById('boot-shell')?.offsetParent && document.body.innerText.trim().slice(0, 80)));
check('open it anyway opens the app', !!app, app);
await sleep(4000); shot('anyway');
console.log(bad ? `--- ${bad} failed` : '--- all passed');
process.exit(bad ? 1 : 0);
