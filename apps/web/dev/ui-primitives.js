/**
 * The UI components rule (CRP634ZP, AGENTS.md "UI components", docs/components.md): the ui
 * components (src/lib/components/ui) own how controls look; app components and pages compose
 * them and lay them out (flex, grid, gap, margin, width, position), nothing more. A look that's
 * missing becomes a variant or a new ui component, not classes at the call site. Two rules:
 *
 * - `ensydo-style/primitive-looks`: look classes passed to a ui component (`<Button>`,
 *   `<Input>`, `<Select.Trigger>`…): heights and sizes, text sizes and colours, corners,
 *   backgrounds, borders, rings, shadows, font weights. (Control sizes: control-sizes.js.)
 * - `ensydo-style/arbitrary-values`: arbitrary values on looks (`h-[50px]`, `p-[7px]`,
 *   `bg-[#fff]`, `[mask:…]`) anywhere in components and pages: they belong in a ui component or
 *   a kit.css token. Arbitrary layout (`w-[…]`, `top-[…]`, `grid-cols-[…]`) is fine.
 *
 * Raw `<button>`, `<input>`, `<select>`, `<textarea>` outside ui/ are refused by
 * `svelte/no-restricted-html-elements` (eslint.config.js). The hits from before these rules are
 * listed in eslint-suppressions.json: a file may lose them, never gain (dev/suppressions-shrink.js).
 */
import { split } from './control-sizes.js';

/** A look, not layout: what a ui component decides */
const LOOK =
  /^(h|min-h|max-h|size|rounded(-[a-z]+)?|bg|border(-[trblxyse])?|ring(-offset)?|shadow|font|leading|tracking|opacity)(-|$)|^text-(?!(left|right|center|start|end|justify|wrap|nowrap|balance|pretty|ellipsis|clip)$)/;
/** Heights that fill or clip a box: layout, not a look */
const LAYOUT = /^((min-|max-)?h|size)-(auto|full|fit|screen|0|px)$|^max-h-/;
/** Kinds of utility whose arbitrary value is a look */
const LOOK_ARBITRARY =
  /^(h|min-h|max-h|size|p[xytblrse]?|text|bg|rounded(-[a-z]+)?|shadow|border(-[trblxyse])?|ring|outline|leading|tracking|font|opacity|fill|stroke)-\[/;

/** Look classes in one string of classes */
export function looks(text) {
  const out = [];
  for (const cls of text.split(/\s+/)) {
    if (!cls) continue;
    const [, bare] = split(cls);
    if (LOOK.test(bare) && !LAYOUT.test(bare) && !/^(h|size|min-h)-control(-\w+)?$/.test(bare))
      out.push(cls);
  }
  return out;
}

/** Arbitrary values on looks in one string of classes */
export function arbitrary(text) {
  const out = [];
  for (const cls of text.split(/\s+/)) {
    if (!cls) continue;
    const [, bare] = split(cls);
    if (LOOK_ARBITRARY.test(bare) || /^\[(?!--)[a-z-]+:.+\]$/.test(bare)) out.push(cls);
  }
  return out;
}

/** Every string literal under a node (a class attribute's value: text, `cn(…)`, ternaries) */
function strings(node, found = []) {
  if (!node || typeof node !== 'object') return found;
  if (Array.isArray(node)) {
    for (const n of node) strings(n, found);
    return found;
  }
  if (node.type === 'Literal' && typeof node.value === 'string') found.push([node, node.value]);
  else if (node.type === 'SvelteLiteral') found.push([node, node.value]);
  else if (node.type === 'TemplateElement') found.push([node, node.value.cooked]);
  for (const key of Object.keys(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range') continue;
    const v = node[key];
    if (v && typeof v === 'object') strings(v, found);
  }
  return found;
}

const primitiveLooks = {
  meta: {
    type: 'suggestion',
    docs: { description: 'ui components own their look; call sites only lay them out' },
    schema: [],
    messages: {
      look: '`{{cls}}` on <{{el}}>: the ui component owns its look. Use a variant or size, or add one in components/ui (docs/components.md).',
    },
  },
  create(context) {
    const source = context.sourceCode ?? context.getSourceCode();
    /** Local names imported from components/ui */
    const ui = new Set();
    return {
      ImportDeclaration(node) {
        if (!/\/components\/ui\//.test(node.source.value)) return;
        for (const s of node.specifiers) ui.add(s.local.name);
      },
      SvelteAttribute(node) {
        if (node.key?.name !== 'class') return;
        const element = node.parent?.parent;
        if (element?.type !== 'SvelteElement' || element.kind !== 'component') return;
        const el = source.getText(element.name);
        if (!ui.has(el.split('.')[0])) return;
        for (const [n, text] of strings(node.value)) {
          if (typeof text !== 'string' || text.length > 4000) continue;
          for (const cls of looks(text))
            context.report({ node: n, messageId: 'look', data: { cls, el } });
        }
      },
    };
  },
};

const arbitraryValues = {
  meta: {
    type: 'suggestion',
    docs: { description: 'No arbitrary values on looks outside the ui components' },
    schema: [],
    messages: {
      arbitrary:
        '`{{cls}}`: an arbitrary look. Use a token (kit.css) or a ui component that has it (docs/components.md).',
    },
  },
  create(context) {
    const report = (node, text) => {
      if (typeof text !== 'string' || text.length > 4000) return;
      for (const cls of arbitrary(text))
        context.report({ node, messageId: 'arbitrary', data: { cls } });
    };
    return {
      Literal: (node) => report(node, node.value),
      TemplateElement: (node) => report(node, node.value.cooked),
      SvelteLiteral: (node) => report(node, node.value),
    };
  },
};

export default {
  rules: { 'primitive-looks': primitiveLooks, 'arbitrary-values': arbitraryValues },
};
