import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  cleanDiagramSource,
  MAX_DIAGRAM_EDGES,
  MAX_DIAGRAM_TEXT,
  MERMAID_SECURE,
  mermaidConfig,
} from './diagram-source.js';

/**
 * The native Android app draws diagrams in a WebView with its own small page (AhwwSInz,
 * apps/android/native/app/src/main/assets/diagram/diagram.js). It sets Mermaid up as the web
 * does, from a copy of diagram-source.ts's rules: this fails when the two drift apart.
 */
const sandbox: { window: { EnsydoDiagram?: unknown } } = { window: {} };
runInNewContext(
  readFileSync(
    new URL('../../../android/native/app/src/main/assets/diagram/diagram.js', import.meta.url),
    'utf8',
  ),
  sandbox,
);
const page = sandbox.window.EnsydoDiagram as {
  cleanDiagramSource: (s: string) => string;
  mermaidConfig: (t: Record<string, string | boolean>) => unknown;
  themeVariables: (t: Record<string, string | boolean>) => Record<string, string | boolean>;
  MERMAID_SECURE: string[];
  MAX_DIAGRAM_TEXT: number;
  MAX_DIAGRAM_EDGES: number;
};

describe('the Android diagram page', () => {
  it('has the same limits and secure keys as the web', () => {
    expect(page.MAX_DIAGRAM_TEXT).toBe(MAX_DIAGRAM_TEXT);
    expect(page.MAX_DIAGRAM_EDGES).toBe(MAX_DIAGRAM_EDGES);
    expect(page.MERMAID_SECURE).toEqual(MERMAID_SECURE);
  });

  it('configures Mermaid as the web does', () => {
    const vars = { darkMode: true, fontFamily: 'sans-serif', background: '#000000' };
    expect(page.mermaidConfig(vars)).toEqual(mermaidConfig(vars));
  });

  it('cleans a diagram’s text as the web does', () => {
    const samples = [
      'flowchart LR\n  A[Plan] --> B{Ready?}',
      '%%{init: {"securityLevel": "loose"}}%%\nflowchart TD\n  A --> B',
      '---\ntitle: My plan\nconfig:\n  theme: forest\n---\nflowchart TD\n  A --> B',
      '---\ntitle: Plain\n---\ngraph TD\n  A --> B',
      '---\ntitle: "quoted: {x}"\n---\ngraph TD\n  A --> B',
      '%%{init: {"theme":"forest"}',
      '  \n  graph TD\n  A --> B  \n',
      '',
    ];
    for (const s of samples) expect(page.cleanDiagramSource(s)).toBe(cleanDiagramSource(s));
  });

  it('colours every part of the diagram from the app’s tokens', () => {
    const vars = page.themeVariables({
      dark: false,
      background: '#111111',
      foreground: '#222222',
      muted: '#333333',
      mutedForeground: '#444444',
      border: '#555555',
      card: '#666666',
    });
    expect(
      Object.values(vars).filter((v) => typeof v === 'string' && v.startsWith('#')),
    ).toHaveLength(Object.keys(vars).length - 3);
    expect(vars.primaryColor).toBe('#666666');
    expect(vars.lineColor).toBe('#444444');
  });
});
