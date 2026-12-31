import prettier from 'eslint-config-prettier';
import path from 'node:path';
import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import ts from 'typescript-eslint';
import frozenToday from './apps/web/dev/frozen-today.js';
import lateProps from './apps/web/dev/late-props.js';
import styleTokens from './apps/web/dev/style-tokens.js';
import controlSizes from './apps/web/dev/control-sizes.js';
import uiPrimitives from './apps/web/dev/ui-primitives.js';

export default defineConfig(
  includeIgnoreFile(path.resolve(import.meta.dirname, '.gitignore')),
  {
    ignores: [
      'apps/web/src/lib/components/ui/**',
      'apps/android/android/**',
      'apps/site/.astro/**',
    ],
  },
  js.configs.recommended,
  ts.configs.recommended,
  svelte.configs.recommended,
  prettier,
  svelte.configs.prettier,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      'no-undef': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: {
      // No projectService: type-aware parsing of .svelte files took 2/3 of the lint time, and
      // the only rule here that uses types is about stores (svelte-check does the type checking).
      parserOptions: {
        extraFileExtensions: ['.svelte'],
        parser: ts.parser,
      },
    },
  },
  {
    // Today's date read once in a $derived or the markup stays yesterday's after midnight.
    files: ['apps/web/src/**/*.svelte', 'apps/web/src/**/*.svelte.ts'],
    plugins: { ensydo: frozenToday },
    rules: { 'ensydo/frozen-today': 'error' },
  },
  {
    // A queued edit runs when its turn comes, maybe once its component is gone (n9VRKRnK).
    files: ['apps/web/src/**/*.svelte'],
    plugins: { 'ensydo-edit': lateProps },
    rules: { 'ensydo-edit/late-props': 'error' },
  },
  {
    // The style kit (docs/style.md): no hand-picked sizes, corners, layers, curves or colours.
    files: ['apps/web/src/**/*.svelte', 'apps/web/src/**/*.ts'],
    ignores: [
      'apps/web/src/routes/dev/**',
      'apps/web/src/lib/components/dev/**',
      'apps/web/src/lib/motion-lab/**',
      'apps/web/src/**/*.test.ts',
      'apps/web/src/lib/paraglide/**',
    ],
    // Control sizes follow the pointer, from kit.css (YizmQ0qO, apps/web/dev/control-sizes.js).
    // The ui components own how controls look, call sites lay them out (CRP634ZP,
    // apps/web/dev/ui-primitives.js); older hits are in eslint-suppressions.json, which only shrinks.
    plugins: {
      'ensydo-style': {
        rules: { ...styleTokens.rules, ...controlSizes.rules, ...uiPrimitives.rules },
      },
    },
    rules: {
      'ensydo-style/tokens': 'error',
      'ensydo-style/control-sizes': 'error',
      'ensydo-style/primitive-looks': 'error',
      'ensydo-style/arbitrary-values': 'error',
      'svelte/no-restricted-html-elements': [
        'error',
        {
          elements: ['button', 'input', 'select', 'textarea'],
          message:
            'Use the ui component (Button, Input, Select, Textarea, Checkbox…) or add a variant in components/ui (docs/components.md).',
        },
      ],
    },
  },
  {
    // One write path: components write through `data.edit(() => coreFn(data.engine(), ...))`
    // (LocalData.edit: queued after earlier edits, read back, the saving marker, "not saved"
    // messages), never with `app.engine` and `app.changed()` themselves. Reads: `data.reader()`.
    files: ['apps/web/src/lib/components/**/*.svelte'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'app',
          property: 'engine',
          message:
            'Write with data.edit(() => coreFn(data.engine(), ...)) (LocalData, from getWorkspace()); read with data.reader().',
        },
      ],
    },
  },
  {
    // A self-hosted server may run without HTTPS, where the browser has no `crypto.randomUUID`: one
    // call while the page loads and the app never starts (e2e/insecure-context.spec.ts).
    files: ['apps/web/src/**/*.svelte', 'apps/web/src/**/*.ts'],
    ignores: ['apps/web/src/routes/dev/**', 'apps/web/src/lib/motion-lab/**', '**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[object.name='crypto'][property.name='randomUUID']",
          message: 'Missing without HTTPS: use randomUuid() from @ensydo/kernel.',
        },
      ],
    },
  },
  {
    // Playwright takes the promise itself for a yes and returns at once: the wait waits for nothing.
    files: ['apps/**/*.ts', 'dev/**/*.ts', 'packages/**/*.ts'],
    ignores: ['apps/web/src/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.property.name='waitForFunction'] > :matches(ArrowFunctionExpression, FunctionExpression)[async=true]:first-child",
          message:
            'waitForFunction does not wait for a promise: use expect.poll(() => page.evaluate(async …)).',
        },
      ],
    },
  },
  {
    // The specs' `test` checks what every test must pass, the hot-path guard (qG079enN) and the
    // motion runtime's checks: e2e's from e2e/helpers.ts, e2e-motion's from e2e-motion/fixtures.ts.
    files: ['apps/web/e2e/**/*.spec.ts', 'apps/web/e2e-motion/**/*.spec.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@playwright/test',
              importNames: ['test'],
              message:
                "Import `test` from './helpers' (e2e) or './fixtures' (e2e-motion): they fail a test on the hot-path guard's reports.",
            },
          ],
        },
      ],
    },
  },
  {
    // The kernel's API as declarations (packages/kernel/src/types, which dev/gen.ts reads): a class
    // keeps its `#private` brand, and an import a declaration only names in a type counts.
    files: ['packages/kernel/src/types/**/*.d.ts'],
    rules: {
      '@typescript-eslint/no-unused-vars': 'off',
      'no-unused-private-class-members': 'off',
    },
  },
  {
    // The kernel's TS takes the time, the time zone and random bytes from its host (packages/kernel
    // src/shell/host.ts, which the WASM takes them from too), so a test can replay a run
    // (docs/decisions/the-core-takes-time-and-randomness-from-its-host.md). A network call's
    // timeout waits real time (calendar-fetch.ts).
    files: ['packages/kernel/src/data/**/*.ts', 'packages/kernel/src/shell/**/*.ts'],
    ignores: ['packages/kernel/src/shell/host.ts', 'packages/kernel/src/shell/calendar-fetch.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        ...[
          ['Date', 'now', 'currentTime()'],
          ['Math', 'random', 'randomBytes(n)'],
          ['crypto', 'getRandomValues', 'randomBytes(n)'],
          ['crypto', 'randomUUID', 'randomUuid() (uuid.ts)'],
          [undefined, 'randombytes_buf', 'randomBytes(n)'],
        ].map(([object, property, instead]) => ({
          object,
          property,
          message: `Take it from the host: ${instead} from host.ts.`,
        })),
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: 'Take it from the host: currentDate() from host.ts.',
        },
        {
          // libsodium's own key and key pair generators draw from its RNG, not the host's.
          selector:
            'CallExpression[callee.property.name=/_keygen$|^crypto_(box|kx|sign)_keypair$/]',
          message:
            'Take it from the host: randomBytes(KEYBYTES) or a *_seed_keypair from host.ts bytes.',
        },
        {
          selector:
            "MemberExpression[object.property.name='crypto'][property.name=/^(getRandomValues|randomUUID)$/]",
          message: 'Take it from the host: randomBytes(n) or randomUuid() from host.ts.',
        },
      ],
    },
  },
  {
    // Plain bookkeeping (timestamps, lookups) inside the app's state classes, not reactive state.
    files: ['apps/web/src/lib/app/*.svelte.ts'],
    rules: { 'svelte/prefer-svelte-reactivity': 'off' },
  },
);
