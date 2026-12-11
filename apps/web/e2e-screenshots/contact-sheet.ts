import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AxeFinding } from '../dev/axe-report';

export interface Shot {
  /** Group on the contact sheet, e.g. "Tasks" */
  area: string;
  /** Short name, unique within the area, e.g. "task-details-panel" */
  name: string;
  layout: 'desktop' | 'phone';
  theme: 'light' | 'dark';
  /** Relative to the output folder */
  file: string;
  /** Borders, rings or outlines cut off on this screen (e2e/helpers' clippedEdges) */
  clipped?: string[];
  /** What axe found on this screen in this theme (axe.ts) */
  axe?: AxeFinding[];
}

export const VARIANTS = [
  ['desktop', 'light'],
  ['desktop', 'dark'],
  ['phone', 'light'],
  ['phone', 'dark'],
] as const;

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** index.html: every shot by area and name, the four variants side by side. */
export function writeContactSheet(dir: string, shots: Shot[], seconds: number) {
  const areas = [...new Set(shots.map((s) => s.area))];
  const sections = areas.map((area) => {
    const names = [...new Set(shots.filter((s) => s.area === area).map((s) => s.name))];
    const rows = names.map((name) => {
      const cells = VARIANTS.flatMap(([layout, theme]) => {
        const shot = shots.find(
          (s) => s.area === area && s.name === name && s.layout === layout && s.theme === theme,
        );
        if (!shot) return [];
        return `<figure class="${layout}"><a href="${esc(shot.file)}"><img loading="lazy" src="${esc(shot.file)}" alt="${esc(`${name} (${layout}, ${theme})`)}"></a><figcaption>${layout} · ${theme}</figcaption></figure>`;
      });
      const clipped = [
        ...new Set(
          shots
            .filter((s) => s.area === area && s.name === name)
            .flatMap((s) => (s.clipped ?? []).map((c) => `${s.layout}: ${c}`)),
        ),
      ];
      const a11y = [
        ...new Set(
          shots
            .filter((s) => s.area === area && s.name === name)
            .flatMap((s) =>
              (s.axe ?? []).map(
                (f) =>
                  `${s.layout}/${s.theme}: ${f.impact} ${f.rule}: ${f.html.map((h) => h.slice(0, 160)).join(' · ')}`,
              ),
            ),
        ),
      ];
      const warn =
        (clipped.length
          ? `<ul class="clipped">${clipped.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`
          : '') +
        (a11y.length
          ? `<ul class="axe">${a11y.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`
          : '');
      return `<section id="${esc(area)}-${esc(name)}"><h3>${esc(name)}</h3>${warn}<div class="row">${cells.join('')}</div></section>`;
    });
    return `<h2 id="${esc(area)}">${esc(area)}</h2>${rows.join('')}`;
  });
  const toc = areas.map((a) => `<a href="#${esc(a)}">${esc(a)}</a>`).join(' · ');
  const cut = new Set(shots.filter((s) => s.clipped).map((s) => `${s.area}/${s.name}/${s.layout}`));
  writeFileSync(
    join(dir, 'index.html'),
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Screenshots</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { margin: 0 auto; max-width: 1800px; padding: 16px; }
  h1 { margin: 0 0 4px; } p, nav { color: gray; margin: 4px 0 16px; }
  h2 { margin: 40px 0 8px; padding-top: 8px; border-top: 2px solid gray; }
  h3 { margin: 16px 0 4px; font-size: 15px; }
  .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-start; }
  figure { margin: 0; } figcaption { font-size: 12px; color: gray; }
  img { display: block; border: 1px solid #8884; border-radius: 6px; }
  .desktop img { width: 440px; height: auto; } .phone img { width: 190px; height: auto; }
  .clipped { color: #c0392b; font-size: 13px; margin: 0 0 6px; padding-left: 18px; }
  .axe { color: #9a6700; font-size: 13px; margin: 0 0 6px; padding-left: 18px; }
</style></head><body>
<h1>Screenshots</h1>
<p>${shots.length} pictures in ${seconds} s.${cut.size ? ` <strong style="color:#c0392b">${cut.size} screens with clipped edges (listed in red).</strong>` : ''} Click one for the full size. Desktop 1280×800, phone 390×844 (2× pixels).</p>
<nav>${toc}</nav>
${sections.join('\n')}
</body></html>
`,
  );
}
