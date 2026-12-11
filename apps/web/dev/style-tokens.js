/**
 * ESLint rule `ensydo-style/tokens`: Tailwind classes that bypass the style kit (docs/style.md,
 * src/routes/kit.css). Every screen picking its own 15 px, 10 px corner, z-index 51 or blue-500
 * is how the app drifted apart (the styling review): one name per thing, changed in
 * one place. Checks every string in components and pages (class attributes, `cn(…)` arguments,
 * constants), class by class, whatever its variants (`hover:`, `dark:`, `!`).
 *
 * A real exception (a fixed-size drawing, a colour picker's swatches) takes
 * `<!-- eslint-disable-next-line ensydo-style/tokens -->` (Svelte markup takes no reason text)
 * or `// eslint-disable-next-line ensydo-style/tokens -- why`.
 */

const PALETTE =
  'red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone';

/** [pattern, what to use instead] — tested against one class without its variants */
export const RULES = [
  [/^text-\[\d+(\.\d+)?(px|rem)\]$/, 'a text size: text-tiny/micro/xs/meta/sm/row/base…'],
  [
    /^leading-\[\d+(\.\d+)?px\]$/,
    'a line height in rem or a leading-* step (px ignores Text size)',
  ],
  [
    /^rounded(-[trblse]{1,2})?-\[\d+(\.\d+)?(px|rem)\]$/,
    'a corner: rounded-control/surface/sheet/pill (or sm/md)',
  ],
  [
    /^z-\[\d+\]$|^z-(40|50|60)$/,
    'a layer: z-(--z-float|dock|overlay|toast|editor), or z-10–30 inside a component',
  ],
  [
    /^(duration|delay)-(\d+|\[\d+m?s\])$/,
    'a motion token: duration-(--motion-fade|pop|move|sheet|morph|panel)',
  ],
  [/^ease-\[/, 'a curve: ease-out, ease-in-out, ease-sheet'],
  [
    new RegExp(
      `^(text|bg|border|ring|fill|stroke|from|via|to|outline|decoration|divide|shadow|caret|accent)-(${PALETTE})-\\d{2,3}(\\/\\d+)?$`,
    ),
    'a colour token: text-success/warning/info/today/inbox, bg-selection, … (kit.css)',
  ],
  [/^bg-black(\/\d+)?$/, 'bg-scrim (glass makes it lighter by itself)'],
  [/^shadow-\[(?!.*var\(--)/, 'shadow-sm (raised) or shadow-lg (float), or a --shadow-* variable'],
];

/** The class without its variants and markers: `dark:hover:!text-[15px]` → `text-[15px]` */
function bare(cls) {
  let depth = 0;
  let cut = 0;
  for (let i = 0; i < cls.length; i++) {
    const c = cls[i];
    if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    else if (c === ':' && depth === 0) cut = i + 1;
  }
  return cls.slice(cut).replace(/^!|!$/g, '').replace(/^-/, '');
}

/** What's wrong with one string of classes: [class, advice][] */
export function check(text) {
  const out = [];
  for (const cls of text.split(/\s+/)) {
    if (!cls) continue;
    const b = bare(cls);
    for (const [re, use] of RULES) if (re.test(b)) out.push([cls, use]);
  }
  return out;
}

const rule = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Tailwind classes use the style kit (docs/style.md)' },
    schema: [],
    messages: { token: '`{{cls}}` bypasses the style kit: use {{use}} (docs/style.md).' },
  },
  create(context) {
    const report = (node, text) => {
      if (typeof text !== 'string' || text.length > 4000) return;
      for (const [cls, use] of check(text))
        context.report({ node, messageId: 'token', data: { cls, use } });
    };
    return {
      Literal: (node) => report(node, node.value),
      TemplateElement: (node) => report(node, node.value.cooked),
      SvelteLiteral: (node) => report(node, node.value),
    };
  },
};

export default { rules: { tokens: rule } };
