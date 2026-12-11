/**
 * ESLint rule `ensydo-style/control-sizes` (YizmQ0qO): layout follows the width, control size
 * follows the pointer. Buttons, fields, selects, tabs and menu items take their height from the
 * control sizes in src/routes/kit.css ("Control sizes": dense with a mouse, finger-sized on touch,
 * by <html data-pointer>), so no call site sizes them again:
 *
 * - no height or size under `pointer-coarse:` / `pointer-fine:` anywhere (the tokens already
 *   follow the pointer: `h-control`, `size-control-sm`, `min-h-control-lg`…);
 * - no height or size under a width breakpoint (`max-sm:`, `md:`…) on a control (`<Button>`,
 *   `<button>`, `<Input>`, a menu item or trigger): a narrow mouse window keeps dense controls;
 * - no plain height or size on the ui `<Button>`, `<Input>`, input group, select trigger or sidebar
 *   button: pick the Button's `size` (xs, sm, lg, icon-*, icon-bar), a field's `h-control-lg`…
 *
 * A deliberate exception takes `<!-- eslint-disable-next-line ensydo-style/control-sizes -->`
 * above the element, or `// eslint-disable-next-line ensydo-style/control-sizes -- why`.
 */

const SIZE = /^(min-|max-)?(h|size)-/;
/** A picked height (not a control size, nor one that follows its box: h-auto, h-full, min-h-…) */
const PICKED = /^(h|size)-(?!(auto|full|fit|control(-\w+)?)$)/;
const POINTER = /^pointer-(coarse|fine)$/;
/** Width breakpoints: `md:`, `max-sm:`, `min-[380px]:`, container `@sm:`, `@max-md:`… */
const WIDTH = /^@?(((max|min)-)?(xs|sm|md|lg|xl|2xl)|(max|min)-\[[^\]]+\])$/;
/** Elements that are controls: the ui components and the plain HTML ones */
const CONTROL =
  /^(Button|button|Input|input|Textarea|textarea|select|InputGroup\.Root)$|\.(Trigger|SubTrigger|Item|CheckboxItem|RadioItem|LinkItem|Close|MenuButton|Input)$/;
/** The ui components the control sizes size by themselves: no picked height on them either */
const SIZED =
  /^(Button|Input|InputGroup\.Root|InputGroup\.Input|Select\.Trigger|Sidebar\.MenuButton)$/;

/** A class split into its variants and the utility: `dark:hover:!h-8` → [['dark','hover'], 'h-8'] */
export function split(cls) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < cls.length; i++) {
    const c = cls[i];
    if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    else if (c === ':' && depth === 0) {
      parts.push(cls.slice(from, i));
      from = i + 1;
    }
  }
  return [parts, cls.slice(from).replace(/^!|!$/g, '').replace(/^-/, '')];
}

/**
 * What's wrong with one string of classes: [class, reason][]. `on` is the element the classes
 * are on: 'sized' (a ui component the control sizes size: Button, Input…), 'control' (another control) or undefined (anything).
 */
export function check(text, on) {
  const out = [];
  for (const cls of text.split(/\s+/)) {
    if (!cls) continue;
    const [variants, bare] = split(cls);
    if (!SIZE.test(bare)) continue;
    if (variants.some((v) => POINTER.test(v))) out.push([cls, 'pointer']);
    else if (on && variants.some((v) => WIDTH.test(v))) out.push([cls, 'width']);
    else if (on === 'sized' && variants.length === 0 && PICKED.test(bare))
      out.push([cls, 'button']);
  }
  return out;
}

const MESSAGES = {
  pointer:
    '`{{cls}}`: control sizes follow the pointer by themselves: use h-control, size-control-sm, min-h-control-lg… (kit.css "Control sizes", docs/style.md).',
  width:
    '`{{cls}}`: a control\'s size follows the pointer, not the width: drop it or use a control size (kit.css "Control sizes", docs/style.md).',
  button:
    '`{{cls}}`: a ui control takes its height from the control sizes: pick a <Button> size (xs, sm, lg, icon-xs, icon-sm, icon, icon-lg, icon-bar), h-control-lg on a field… (docs/style.md).',
};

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

const rule = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Control sizes come from kit.css and follow the pointer' },
    schema: [],
    messages: MESSAGES,
  },
  create(context) {
    const source = context.sourceCode ?? context.getSourceCode();
    /** Strings checked as part of a control's class attribute (not again as plain strings) */
    const seen = new Set();
    const report = (node, text, on) => {
      if (typeof text !== 'string' || text.length > 4000) return;
      for (const [cls, why] of check(text, on))
        context.report({ node, messageId: why, data: { cls } });
    };
    return {
      SvelteAttribute(node) {
        if (node.key?.name !== 'class') return;
        const element = node.parent?.parent;
        if (element?.type !== 'SvelteElement') return;
        const name = source.getText(element.name);
        if (!CONTROL.test(name)) return;
        const on = SIZED.test(name) ? 'sized' : 'control';
        for (const [n, text] of strings(node.value)) {
          seen.add(n);
          report(n, text, on);
        }
      },
      Literal: (node) => !seen.has(node) && report(node, node.value),
      TemplateElement: (node) => !seen.has(node) && report(node, node.value.cooked),
      SvelteLiteral: (node) => !seen.has(node) && report(node, node.value),
    };
  },
};

export default { rules: { 'control-sizes': rule } };
