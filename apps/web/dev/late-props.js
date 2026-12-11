/**
 * ESLint rule `ensydo/late-props`: a component's props (and `$derived` values, which may come from
 * them) read inside the function given to `data.edit`. That function runs when its turn comes in
 * the queue, after the edits before it, often once the component is gone (its details closed),
 * when a prop is `undefined`: the write throws and the user only sees "Your last change wasn't
 * saved." (n9VRKRnK, dldyHTzs). Take what the write needs in a `const` before `data.edit`.
 * Also follows the component's own functions the edit calls. Values passed in (parameters) and
 * `$state` are fine: they keep their value.
 */

const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration']);

/** `data.edit(…)` (also `ws.data.edit(…)`) */
const isEdit = (node) =>
  node.type === 'CallExpression' &&
  node.callee.type === 'MemberExpression' &&
  !node.callee.computed &&
  node.callee.property.name === 'edit' &&
  ((node.callee.object.type === 'Identifier' && node.callee.object.name === 'data') ||
    (node.callee.object.type === 'MemberExpression' &&
      !node.callee.object.computed &&
      node.callee.object.property.name === 'data'));

/** `$props()`, `$derived(…)` or `$derived.by(…)`: the rune a declaration's value comes from */
const rune = (init) => {
  if (init?.type !== 'CallExpression') return null;
  const c = init.callee;
  if (c.type === 'Identifier' && (c.name === '$props' || c.name === '$derived')) return c.name;
  if (
    c.type === 'MemberExpression' &&
    c.object.type === 'Identifier' &&
    c.object.name === '$derived'
  )
    return '$derived';
  return null;
};

/** Every node under `node` (not into nested functions' own scopes: they're walked too) */
function walk(node, visit, keys) {
  visit(node);
  for (const key of keys[node.type] ?? Object.keys(node)) {
    if (key === 'parent') continue;
    const child = node[key];
    if (Array.isArray(child)) {
      for (const c of child) if (c && typeof c.type === 'string') walk(c, visit, keys);
    } else if (child && typeof child.type === 'string') walk(child, visit, keys);
  }
}

/** @type {import('eslint').Rule.RuleModule} */
export const lateProps = {
  meta: {
    type: 'problem',
    docs: { description: "a component's props read when a queued edit's turn comes" },
    messages: {
      late: "'{{name}}' is read when the edit's turn comes, maybe once the component is gone (then undefined): take what the write needs in a const before data.edit.",
      lateVia:
        "'{{name}}' is read (in {{via}}) when the edit's turn comes, maybe once the component is gone (then undefined): take what the write needs in a const before data.edit.",
    },
    schema: [],
  },
  create(context) {
    const source = context.sourceCode;
    const keys = source.visitorKeys;

    /** A variable's own declaration is a prop or a $derived of the component's script */
    const reactive = (variable) =>
      variable?.defs.some(
        (d) =>
          d.type === 'Variable' &&
          rune(d.node.init) &&
          // The component's top level, not a local inside a function.
          !hasFunctionAbove(d.node),
      );
    const hasFunctionAbove = (node) => {
      for (let n = node.parent; n; n = n.parent) if (FUNCTIONS.has(n.type)) return true;
      return false;
    };
    /** The component's own function a variable names: `function f() {}` or `const f = () => …` */
    const functionOf = (variable) => {
      for (const d of variable?.defs ?? []) {
        if (hasFunctionAbove(d.node)) continue;
        if (d.type === 'FunctionName') return d.node;
        if (d.type === 'Variable' && FUNCTIONS.has(d.node.init?.type)) return d.node.init;
      }
      return null;
    };
    const resolve = (id) => {
      for (let scope = source.getScope(id); scope; scope = scope.upper) {
        const v = scope.set.get(id.name);
        if (v) return v;
      }
      return null;
    };

    return {
      CallExpression(node) {
        if (!isEdit(node)) return;
        const fn = node.arguments[0];
        if (!fn || !FUNCTIONS.has(fn.type)) return;
        const reported = new Set();
        const seen = new Set();
        const scan = (body, via) => {
          if (seen.has(body)) return;
          seen.add(body);
          walk(
            body,
            (n) => {
              if (n.type !== 'Identifier') return;
              // A property name (`x.task`, `{ task: … }`) isn't a read of a variable.
              const p = n.parent;
              if (p?.type === 'MemberExpression' && p.property === n && !p.computed) return;
              if (p?.type === 'Property' && p.key === n && !p.computed && !p.shorthand) return;
              const v = resolve(n);
              if (!v) return;
              if (reactive(v)) {
                if (reported.has(v)) return;
                reported.add(v);
                context.report({
                  node: via ?? n,
                  messageId: via ? 'lateVia' : 'late',
                  data: { name: n.name, via: via?.name },
                });
                return;
              }
              const f = functionOf(v);
              if (f && p?.type === 'CallExpression' && p.callee === n) scan(f.body, via ?? n);
            },
            keys,
          );
        };
        scan(fn.body, null);
      },
    };
  },
};

export default { rules: { 'late-props': lateProps } };
