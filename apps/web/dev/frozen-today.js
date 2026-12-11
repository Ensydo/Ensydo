/**
 * ESLint rule `ensydo/frozen-today`: `localDate()` (today's date) inside a `$derived` or in a
 * component's markup reads no reactive state, so Svelte computes it once and keeps it: a view left
 * open overnight goes on showing, and writing, yesterday (lMMd0Ihe: habit check-ins after midnight
 * went to the day before). Use the workspace's clock, `getWorkspace().nav.today`, which moves on
 * at midnight and when the page comes back. Fine: calls in event handlers and other functions
 * (they run when used), and `… ?? localDate()` as the fallback outside a workspace.
 */

const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration']);

/** `$derived.by(…)` */
const isDerivedBy = (node) =>
  node?.type === 'CallExpression' &&
  node.callee.type === 'MemberExpression' &&
  node.callee.object.type === 'Identifier' &&
  node.callee.object.name === '$derived' &&
  node.callee.property.name === 'by';

/** `$derived(…)` or `$derived.by(…)` */
const isDerived = (node) =>
  isDerivedBy(node) ||
  (node?.type === 'CallExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.name === '$derived');

/** @type {import('eslint').Rule.RuleModule} */
export const frozenToday = {
  meta: {
    type: 'problem',
    docs: { description: "today's date read once in a $derived or the markup" },
    messages: {
      frozen:
        "localDate() here is computed once and stays yesterday's after midnight: use the workspace's clock (getWorkspace().nav.today).",
    },
    schema: [],
  },
  create(context) {
    return {
      'CallExpression[callee.name="localDate"][arguments.length=0]'(node) {
        const parent = node.parent;
        if (
          parent?.type === 'LogicalExpression' &&
          parent.operator === '??' &&
          parent.right === node
        )
          return;
        for (let n = node.parent; n; n = n.parent) {
          // A function runs when it's called, except $derived.by's, which is the derived itself.
          if (FUNCTIONS.has(n.type) && !isDerivedBy(n.parent)) return;
          // The script's own statements: a plain value of the component's start, used as such.
          if (n.type === 'SvelteScriptElement') return;
          if (isDerived(n) || n.type.startsWith('Svelte')) {
            context.report({ node, messageId: 'frozen' });
            return;
          }
        }
      },
    };
  },
};

export default { rules: { 'frozen-today': frozenToday } };
