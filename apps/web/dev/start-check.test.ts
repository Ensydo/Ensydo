import { describe, expect, it } from 'vitest';
import {
  labInStart,
  labMarkers,
  literals,
  mermaidInStart,
  PAGE,
  partsInStart,
} from './start-check.ts';

describe('start-check', () => {
  it("takes a lab's long quoted strings with a space", () => {
    const source = `const s = [{ title: 'Tick a checklist line', id: 'non-scaling-stroke' }, "Fold Completed (checklist)", \`Drag the \${x} line along\`, 'short one'];`;
    expect(literals(source)).toEqual(['Tick a checklist line', 'Fold Completed (checklist)']);
  });

  it('leaves out what other sources hold too', () => {
    const lab = new Map([
      ['src/lib/motion-lab/scenarios.ts', `'Tick a checklist line', 'Open the task details'`],
    ]);
    const markers = labMarkers(lab, `m.title('Open the task details')`);
    expect([...markers]).toEqual([['Tick a checklist line', 'src/lib/motion-lab/scenarios.ts']]);
  });

  it("finds the lab's strings in the start's scripts", () => {
    const markers = new Map([['Tick a checklist line', 'src/lib/motion-lab/scenarios.ts']]);
    const scripts = new Map([
      ['_app/immutable/chunks/a.js', 'const t="Tick a checklist line";'],
      ['_app/immutable/chunks/b.js', 'const t="Something else";'],
    ]);
    expect(labInStart(scripts, markers)).toEqual([
      ['_app/immutable/chunks/a.js', 'Tick a checklist line', 'src/lib/motion-lab/scenarios.ts'],
    ]);
    expect(labInStart(new Map([['b.js', 'x']]), markers)).toEqual([]);
  });

  it("finds a later part that's among the start's scripts", () => {
    const manifest = {
      'src/lib/components/app/MainApp.svelte': {
        file: 'main.js',
        dynamicImports: ['src/lib/components/app/Settings.svelte'],
      },
      'src/lib/components/app/MainPane.svelte': {
        file: 'main.js',
        dynamicImports: ['src/lib/components/app/CalendarPage.svelte'],
      },
      'src/lib/components/app/Settings.svelte': { file: 'settings.js' },
      'src/lib/components/app/CalendarPage.svelte': { file: 'calendar.js' },
    };
    expect(partsInStart(manifest, ['main.js', 'calendar.js'])).toEqual([
      'src/lib/components/app/CalendarPage.svelte',
    ]);
    expect(partsInStart(manifest, ['main.js'])).toEqual([]);
  });

  it("finds a screen before the app among the start's scripts, but not MainApp (6XlCkb0G)", () => {
    const page = '.svelte-kit/generated/build/client-optimized/nodes/2.js';
    const manifest = {
      [page]: {
        file: 'page.js',
        dynamicImports: [
          'src/lib/components/app/MainApp.svelte',
          'src/lib/components/app/LoginScreen.svelte',
        ],
      },
      'src/lib/components/app/MainApp.svelte': { file: 'main.js' },
      'src/lib/components/app/LoginScreen.svelte': { file: 'login.js' },
    };
    const nodeOf = (k: string) => (k === page ? `export { default } from '../${PAGE}';` : '');
    expect(partsInStart(manifest, ['page.js', 'main.js', 'login.js'], nodeOf)).toEqual([
      'src/lib/components/app/LoginScreen.svelte',
    ]);
    expect(partsInStart(manifest, ['page.js', 'main.js'], nodeOf)).toEqual([]);
  });

  it("finds Mermaid among the start's scripts", () => {
    const manifest = {
      'src/lib/diagram-render.ts': { file: 'render.js', dynamicImports: ['m'] },
      'node_modules/.pnpm/mermaid@12.2.0/node_modules/mermaid/dist/mermaid.core.mjs': {
        file: 'mermaid.js',
      },
    };
    expect(mermaidInStart(manifest, ['main.js', 'render.js'])).toEqual([]);
    expect(mermaidInStart(manifest, ['main.js', 'mermaid.js'])).toEqual([
      'node_modules/.pnpm/mermaid@12.2.0/node_modules/mermaid/dist/mermaid.core.mjs',
    ]);
  });
});
