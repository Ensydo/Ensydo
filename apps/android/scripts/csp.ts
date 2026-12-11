/**
 * The Android app's Content-Security-Policy. Its pages come from the app itself (the APK's
 * assets, served at https://localhost with no headers of ours), so the
 * policy rides in index.html as a `<meta>`, the first element of `<head>`. It is the desktop app's
 * (apps/desktop/src/serve.ts: the bundle's own scripts and index.html's inline ones by hash,
 * fetches and images to any server, since the user picks it) without `frame-ancestors`, which a
 * meta can't set. Capacitor's bridge isn't affected: WebView ≥ 111 adds it as a document-start
 * script, outside the page's policy.
 *
 *   tsx scripts/csp.ts <index.html>            puts the policy into that file
 *   tsx scripts/csp.ts --check <index.html>    fails unless the file carries it, hashes matching
 *
 * The only path to the phone (the app takes no live updates since v5HB8aXi) goes through here:
 * `cap copy` / `cap sync` run it on the APK's copy (the `capacitor:copy:after` hook in
 * package.json, ANDROID_INDEX). `cap sync` only logs a failed copy and carries on, so its
 * `capacitor:sync:after` hook checks the copy (and fails the sync).
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentSecurityPolicy } from '../../desktop/src/serve';

/** Where `cap copy` leaves the web app's index.html, from apps/android. */
export const ANDROID_INDEX = 'android/app/src/main/assets/public/index.html';

/** The page's inline scripts as CSP hash sources (as the desktop app and the server count them). */
function inlineScriptHashes(html: string): string[] {
  return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
    (m) => `'sha256-${createHash('sha256').update(m[1]!).digest('base64')}'`,
  );
}

/** `html` with the policy as the first element of its `<head>`. */
export function withCsp(html: string): string {
  if (/http-equiv=["']?content-security-policy/i.test(html))
    throw new Error('index.html has a Content-Security-Policy already');
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (!head) throw new Error('index.html has no <head>');
  const policy = contentSecurityPolicy(inlineScriptHashes(html))
    .split('; ')
    .filter((d) => !d.startsWith('frame-ancestors'))
    .join('; ');
  if (policy.includes('"')) throw new Error('the policy can’t go in an attribute');
  const at = head.index + head[0].length;
  const meta = `\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`;
  return html.slice(0, at) + meta + html.slice(at);
}

/** Throws unless `html` carries the policy withCsp gives it, for the scripts it has now. */
export function checkCsp(html: string): void {
  const meta = /\n {4}<meta http-equiv="Content-Security-Policy" content="[^"]*" \/>/.exec(html);
  if (!meta) throw new Error('index.html has no Content-Security-Policy');
  const without = html.slice(0, meta.index) + html.slice(meta.index + meta[0].length);
  if (withCsp(without) !== html)
    throw new Error('index.html’s Content-Security-Policy doesn’t match its scripts');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const platform = process.env.CAPACITOR_PLATFORM_NAME;
  const check = process.argv[2] === '--check';
  const file = process.argv[check ? 3 : 2];
  if (!file) throw new Error('usage: csp.ts [--check] <index.html>');
  // The hooks run for every platform `cap copy` is given; there is only Android.
  if (!platform || platform === 'android') {
    const html = readFileSync(file, 'utf8');
    if (check) checkCsp(html);
    else writeFileSync(file, withCsp(html));
    console.log(`Content-Security-Policy ${check ? 'checked' : 'put'} in ${file}`);
  }
}
