import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanDiagramSource,
  diagramHash,
  isDiagramLanguage,
  knownSize,
  MAX_SIZES,
  rememberSize,
  resetSizes,
  MERMAID_SECURE,
  mermaidConfig,
} from './diagram-source.js';

describe('cleanDiagramSource', () => {
  it('keeps an ordinary diagram as written', () => {
    const text = 'flowchart LR\n  A[Plan] --> B{Ready?}\n  B -- yes --> C[Ship]';
    expect(cleanDiagramSource(text)).toBe(text);
  });

  it('drops init directives that would loosen security', () => {
    const text = [
      '%%{init: {"securityLevel": "loose", "htmlLabels": true}}%%',
      'flowchart TD',
      '  A --> B',
    ].join('\n');
    const clean = cleanDiagramSource(text);
    expect(clean).not.toContain('%%{');
    expect(clean).not.toContain('loose');
    expect(clean).toBe('flowchart TD\n  A --> B');
  });

  it('drops directives in the middle, several of them, and other names', () => {
    const text =
      'flowchart TD\n%%{ initialize: { "theme": "dark" } }%%\nA --> B\n%%{wrap}%%\n%%{config: {"themeCSS": "*{x:y}"}}%%';
    const clean = cleanDiagramSource(text);
    expect(clean).not.toMatch(/%%\{|themeCSS|initialize|wrap/);
  });

  it('drops an unclosed directive (Mermaid reads those too)', () => {
    const clean = cleanDiagramSource('flowchart TD\nA --> B\n%%{init: {"securityLevel": "loose"');
    expect(clean).toBe('flowchart TD\nA --> B');
  });

  it('drops a directive spread over lines', () => {
    const text = 'flowchart TD\n%%{\n  init: {\n    "securityLevel": "loose"\n  }\n}%%\nA --> B';
    expect(cleanDiagramSource(text)).toBe('flowchart TD\n\nA --> B');
  });

  it('drops front-matter config, keeping a plain title', () => {
    const text = [
      '---',
      'title: Release flow',
      'config:',
      '  securityLevel: loose',
      '  themeCSS: "body { display: none }"',
      '  flowchart:',
      '    htmlLabels: true',
      '---',
      'flowchart LR',
      '  A --> B',
    ].join('\n');
    const clean = cleanDiagramSource(text);
    expect(clean).toBe('---\ntitle: Release flow\n---\nflowchart LR\n  A --> B');
  });

  it('drops a title that carries YAML syntax', () => {
    const text = '---\ntitle: &a { securityLevel: loose }\n---\nflowchart LR\nA --> B';
    expect(cleanDiagramSource(text)).toBe('flowchart LR\nA --> B');
  });

  it('drops front matter with Windows line ends', () => {
    const text = '---\r\nconfig:\r\n  securityLevel: loose\r\n---\r\nflowchart LR\r\nA --> B';
    expect(cleanDiagramSource(text)).toBe('flowchart LR\r\nA --> B');
  });

  it('leaves a %% comment alone', () => {
    expect(cleanDiagramSource('flowchart LR\n%% just a note\nA --> B')).toBe(
      'flowchart LR\n%% just a note\nA --> B',
    );
  });
});

describe('isDiagramLanguage', () => {
  it('is mermaid only', () => {
    expect(isDiagramLanguage('mermaid')).toBe(true);
    expect(isDiagramLanguage('Mermaid')).toBe(true);
    expect(isDiagramLanguage('js')).toBe(false);
    expect(isDiagramLanguage(null)).toBe(false);
  });
});

describe('mermaidConfig', () => {
  const config = mermaidConfig({ primaryColor: '#fff', fontFamily: 'Inter, sans-serif' });

  it('is strict, with SVG text labels', () => {
    expect(config.securityLevel).toBe('strict');
    expect(config.htmlLabels).toBe(false);
    expect(config.flowchart.htmlLabels).toBe(false);
  });

  it('keeps every key it sets out of reach of a diagram', () => {
    for (const key of Object.keys(config)) expect(MERMAID_SECURE).toContain(key);
  });
});

describe('diagram sizes (the place a diagram keeps before it draws)', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    resetSizes();
  });

  it('remembers a size across page loads, keyed by a short hash, not the text', () => {
    rememberSize('flowchart LR\n  A --> B', { width: 320.4, height: 80 });
    resetSizes();
    expect(knownSize('flowchart LR\n  A --> B')).toEqual({ width: 320, height: 80 });
    // The same diagram with the editor's surrounding blank lines
    expect(knownSize('\nflowchart LR\n  A --> B\n')).toEqual({ width: 320, height: 80 });
    expect(knownSize('flowchart LR\n  A --> C')).toBeNull();
    expect(store.get('ensydo:diagram-sizes')).not.toContain('flowchart');
  });

  it('hashes differently for different text, the same for the same', () => {
    expect(diagramHash('a --> b')).toBe(diagramHash('a --> b'));
    expect(diagramHash('a --> b')).not.toBe(diagramHash('a --> c'));
    expect(diagramHash('a --> b')).toMatch(/^[0-9a-z]{1,7}$/);
  });

  it('keeps only the newest sizes', () => {
    for (let i = 0; i <= MAX_SIZES; i++) rememberSize(`graph ${i}`, { width: i + 1, height: 1 });
    resetSizes();
    expect(knownSize('graph 0')).toBeNull();
    expect(knownSize(`graph ${MAX_SIZES}`)).toEqual({ width: MAX_SIZES + 1, height: 1 });
  });

  it('ignores empty sizes and spoilt storage', () => {
    rememberSize('x', { width: 0, height: 10 });
    expect(knownSize('x')).toBeNull();
    store.set('ensydo:diagram-sizes', '{nope');
    resetSizes();
    expect(knownSize('x')).toBeNull();
    store.set('ensydo:diagram-sizes', JSON.stringify([['k', 'w', 1], 5, [diagramHash('y'), 3, 4]]));
    resetSizes();
    expect(knownSize('y')).toEqual({ width: 3, height: 4 });
  });
});
