/**
 * The emulator's Chrome, used as a person would, for ways.sh.
 *
 *   node browser.ts approve <email>            waits for the page the app opens (/app-signin), logs in
 *                                              there and says yes: the page sends the app back
 *   node browser.ts reset <link> <recovery key>   sets the password ENSYDO_NEW_PASSWORD by a mailed link
 *
 * It says "ready" once Chrome is up: only then may the app open its page.
 */
import { _android, type BrowserContext, type Page } from '@playwright/test';

const OUT = process.env.OUT ?? '.';
const [what, ...rest] = process.argv.slice(2);
const say = (text: string) => console.log(`browser: ${text}`);

const [device] = await _android.devices();
if (!device) throw new Error('no emulator');
const chrome: BrowserContext = await device.launchBrowser();
chrome.setDefaultTimeout(90_000);
let page: Page | undefined;
/** As old-app.ts: a lost connection to the emulator before the page was touched ends it with this code,
 *  and ways.sh may start it again. */
const LOST_BEFORE_START = 75;
let started = false;
try {
  if (what === 'approve') {
    const asked = (p: Page) => p.url().includes('/app-signin');
    const opened = new Promise<Page>((found) => {
      const look = setInterval(() => {
        const p = chrome.pages().find(asked);
        if (!p) return;
        clearInterval(look);
        found(p);
      }, 500);
    });
    say('ready');
    page = await Promise.race([
      opened,
      new Promise<never>((_, no) => {
        setTimeout(() => no(new Error('the app never opened its page')), 120_000).unref();
      }),
    ]);
    say('the page is there');
    const email = page.locator('#email');
    const start = page.getByTestId('start-login');
    await email.or(start).first().waitFor();
    if (await start.isVisible()) await start.click();
    await email.fill(rest[0]!);
    await page.locator('#password').fill(process.env.ENSYDO_PASSWORD!);
    await page.locator('#password').press('Enter');
    const yes = page.getByTestId('handoff-ok');
    await yes.waitFor();
    await device.screenshot({ path: `${OUT}/browser-asks.png` });
    await yes.click();
    // Chrome hands over to the app; closed any sooner, it wouldn't.
    await new Promise((r) => setTimeout(r, 15_000));
  } else if (what === 'reset') {
    page = chrome.pages()[0] ?? (await chrome.newPage());
    say('ready');
    await page.goto(rest[0]!);
    const key = page.getByTestId('reset-key').locator('input, textarea').first();
    await key.waitFor();
    started = true;
    await key.fill(rest[1]!);
    await page.locator('button[type=submit]').click();
    await page.locator('#password').fill(process.env.ENSYDO_NEW_PASSWORD!);
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/auth/password/reset') && r.request().method() === 'POST',
    );
    await page.locator('button[type=submit]').click();
    const status = (await saved).status();
    if (status >= 300) throw new Error(`the new password wasn't taken: ${status}`);
  } else {
    throw new Error(`what is ${what}?`);
  }
  say(`${what} done`);
} catch (e) {
  if (
    what === 'reset' &&
    !started &&
    /has been closed|device offline|ECONNRESET|socket hang up/i.test(String(e))
  ) {
    // (Closing would wait for a device that isn't there.)
    console.error(`the connection was lost before the page was touched: ${(e as Error).name}`);
    process.exit(LOST_BEFORE_START);
  }
  await device.screenshot({ path: `${OUT}/browser-failed.png` }).catch(() => {});
  throw e;
} finally {
  await chrome.close().catch(() => {});
  await device.close();
}
