import { shortId } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { routeLaunch, type LaunchRoute, type LaunchState } from './launch-route';

const ORIGIN = 'https://ensydo.example';
const WEB: LaunchState = { bundled: false, extension: false };
const APP: LaunchState = { bundled: true, extension: false };
const EXTENSION: LaunchState = { bundled: false, extension: true };

const TASK = '0b7e3a0e-8a47-4d2c-9a39-5f1c2b7d9e10';
const LINK_HASH = `#${'a'.repeat(22)}.${'b'.repeat(43)}`;

const NOTHING: LaunchRoute = {
  address: null,
  link: null,
  handoff: null,
  join: null,
  reset: null,
  task: null,
  reminder: null,
  loginError: null,
};

/** [what, path + query + hash, where it runs, what differs from NOTHING ('href': the URL itself)] */
const CASES: [string, string, LaunchState, Partial<Record<keyof LaunchRoute, unknown>>][] = [
  ['the start page', '/', WEB, {}],
  ['a list', '/l/abc', WEB, {}],
  ['a hash of its own', '/#token=x', WEB, {}],

  // Links with a path of their own: the address goes back to /, their query isn't read.
  ['a device link', `/link${LINK_HASH}`, WEB, { link: 'href', address: '/' }],
  ['a device link that is not one', '/link#nope', WEB, { link: 'href', address: '/' }],
  ['a device link in the app', `/link${LINK_HASH}`, APP, { link: 'href', address: '/' }],
  ["a device link's query", `/link?task=${shortId(TASK)}`, WEB, { link: 'href', address: '/' }],
  ['a sign-in for the app', '/app-signin#c=x&s=y&k=z', WEB, { handoff: 'href', address: '/' }],
  ['a sign-in for the app, in the app', '/app-signin#c=x', APP, {}],
  ['a sign-in for the app, in the extension', '/app-signin#c=x', EXTENSION, {}],
  [
    'a sign-in for the app, in the app, with a query',
    '/app-signin?login_error=blocked',
    APP,
    { loginError: 'blocked', address: '/' },
  ],
  [
    'a sign-in link with a query',
    '/app-signin?login_error=blocked',
    WEB,
    { handoff: 'href', address: '/' },
  ],
  ['an invitation', '/join#token=inv1', WEB, { join: 'inv1', address: '/' }],
  ['an invitation without a token', '/join', WEB, { address: '/' }],
  ['an invitation with an empty token', '/join#token=', WEB, { address: '/' }],
  ['an invitation in the app', '/join#token=inv1', APP, { join: 'inv1', address: '/' }],
  ['an old email confirmation link', '/verify-email#token=v1', WEB, { address: '/' }],
  [
    'a password reset',
    '/reset-password#token=r1&email=a%40example.com',
    WEB,
    { reset: { token: 'r1', email: 'a@example.com' }, address: '/' },
  ],
  ['a password reset without an email', '/reset-password#token=r1', WEB, { address: '/' }],
  ['a password reset without a token', '/reset-password#email=a%40b.c', WEB, { address: '/' }],
  [
    "a password reset's query",
    '/reset-password?login_error=expired#token=r1&email=e',
    WEB,
    { reset: { token: 'r1', email: 'e' }, address: '/' },
  ],

  // The query of any other path.
  ['a reminder notification', `/?task=${shortId(TASK)}`, WEB, { task: TASK, address: '/' }],
  ['a task in a list', `/l/abc?task=${shortId(TASK)}`, WEB, { task: TASK, address: '/' }],
  ['a task that is not a short ID', `/?task=${TASK}`, WEB, {}],
  ['an empty task', '/?task=', WEB, {}],
  [
    'a reminder email',
    '/?reminder=tok&at=1700000000000',
    WEB,
    { reminder: { token: 'tok', at: 1700000000000 }, address: '/' },
  ],
  ['a reminder email without a time', '/?reminder=tok', WEB, {}],
  ['a reminder email with time 0', '/?reminder=tok&at=0', WEB, {}],
  ['a reminder email with a time that is no number', '/?reminder=tok&at=soon', WEB, {}],
  ['a time without a reminder', '/?at=1700000000000', WEB, {}],
  ['a failed login', '/?login_error=expired', WEB, { loginError: 'expired', address: '/' }],
  ['a failed login in the app', '/?login_error=x', APP, { loginError: 'x', address: '/' }],
  ['an empty login error', '/?login_error=', WEB, {}],
  [
    'everything a query can hold',
    `/l/x?task=${shortId(TASK)}&reminder=t&at=5&login_error=blocked`,
    WEB,
    { task: TASK, reminder: { token: 't', at: 5 }, loginError: 'blocked', address: '/' },
  ],
];

describe('routeLaunch', () => {
  it.each(CASES)('%s: %s', (_, path, state, differs) => {
    const href = ORIGIN + path;
    const expected = Object.fromEntries(
      Object.entries({ ...NOTHING, ...differs }).map(([k, v]) => [k, v === 'href' ? href : v]),
    );
    expect(routeLaunch(href, state)).toEqual(expected);
  });
});
