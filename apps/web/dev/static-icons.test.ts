import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Component } from 'svelte';
import { createServer, type Plugin, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { staticIcon, staticIcons } from './static-icons.js';

const src = new URL('../src', import.meta.url).pathname;
const sources = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.(svelte|ts)$/.test(f))
  .map((f) => readFileSync(join(src, f), 'utf8'));
/** The icons the app imports */
const icons = [
  ...new Set(
    sources.flatMap((s) => [...s.matchAll(/@lucide\/svelte\/icons\/([\w-]+)/g)].map((m) => m[1]!)),
  ),
].sort();

const PROPS: Record<string, unknown>[] = [
  {},
  { class: 'size-4 opacity-50' },
  { class: ['size-4', { 'opacity-50': true, hidden: false }] },
  { class: undefined, strokeWidth: 2.5 },
  { 'aria-hidden': 'true', class: 'size-4' },
  { 'aria-label': 'Pinned', role: 'img', 'data-testid': 'pin' },
  { 'aria-label': undefined },
  { size: 16, color: 'red', style: 'opacity: 0.5' },
  { width: 10, height: '1em', stroke: 'blue', fill: 'currentColor' },
];

const load = async (plugins: Plugin[]) => {
  const server = await createServer({
    configFile: false,
    root: new URL('..', import.meta.url).pathname,
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    ssr: { noExternal: ['@lucide/svelte'] },
    plugins: [...plugins, svelte({ configFile: false })],
  });
  return server;
};

/** The markup without Svelte's comments, each tag's attributes in order of name */
const plain = (html: string) =>
  html
    .replace(/<!--.*?-->/g, '')
    .replace(/<\/(?:path|circle|rect|line|polyline|polygon|ellipse)>/g, '')
    .replace(/<([a-z]+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>/g, (_, tag: string, attrs: string) => {
      const sorted = (attrs.match(/[\w-]+(?:="[^"]*")?/g) ?? []).sort();
      return `<${[tag, ...sorted].join(' ')}>`;
    })
    .trim();

describe('static icons', () => {
  let lucide: ViteDevServer;
  let ours: ViteDevServer;
  beforeAll(async () => {
    [lucide, ours] = await Promise.all([load([]), load([staticIcons()])]);
  }, 60_000);
  afterAll(() => Promise.all([lucide.close(), ours.close()]));

  it('draw every icon of the app as Lucide does, none of them built at runtime', async () => {
    expect(icons.length).toBeGreaterThan(100);
    const html = async (server: ViteDevServer) => {
      const { render } = (await server.ssrLoadModule('svelte/server')) as {
        render: (c: Component, o: { props: Record<string, unknown> }) => { body: string };
      };
      const out: Record<string, string> = {};
      /** Icons with a loop in their markup (Svelte's comment for a block): over their shapes */
      const built: string[] = [];
      for (const icon of icons) {
        const { default: Icon } = (await server.ssrLoadModule(`@lucide/svelte/icons/${icon}`)) as {
          default: Component;
        };
        for (const [i, props] of PROPS.entries()) {
          const { body } = render(Icon, { props });
          out[`${icon} ${i}`] = plain(body);
          if (!i && /<svg.*<!--\[/.test(body)) built.push(icon);
        }
      }
      return { out, built };
    };
    const [a, b] = await Promise.all([html(lucide), html(ours)]);
    expect(b.out).toEqual(a.out);
    expect(a.out['grip-vertical 1']).toContain('<circle');
    expect(a.built).toEqual(icons);
    expect(b.built).toEqual([]);
  }, 120_000);

  it('leaves what it does not know as it is', () => {
    expect(staticIcon('<svg></svg>')).toBeNull();
  });

  it('the app does not use what they leave out', () => {
    for (const s of sources)
      expect(s).not.toMatch(/absoluteStrokeWidth|nonScalingStroke|setLucide(?:Props|Context)/);
  });
});
