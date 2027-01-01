// ESLint (flat config): the recommended rules of ESLint, typescript-eslint and eslint-plugin-ember,
// with the template rules of eslint-plugin-ember (the rules of ember-template-lint). `pnpm lint`.
import js from '@eslint/js'
import ts from 'typescript-eslint'
import ember from 'eslint-plugin-ember/recommended'
import emberTemplates from 'eslint-plugin-ember/configs/template-lint-migration'
import globals from 'globals'

/** The Ember packages: the app, the guide, the engine and its host app. */
const EMBER = '{app,docs-app,packages}'

const inEmber = config => ({ ...config, files: [`${EMBER}/**/*.{ts,gts}`] })

export default ts.config(
  {
    ignores: [
      '**/dist/',
      '**/dist-test/',
      '**/dist-jig/',
      '**/dist-demo/',
      '**/tmp/',
      '**/node_modules/',
      '.claude/',
      'app/app/generated/',
      '*/public/',
      // The built site, its guide and its stories.
      'docs/',
      // The Workbench release kit and the shared footer: copies, written by their scripts.
      'scripts/release-kit/',
      'scripts/workbench-footer/',
      'docs-app/app/components/workbench-{footer,header}.gts',
    ],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    rules: {
      // `const { html, ...fields } = page` leaves `html` out of `fields`.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      // The app uses legacy decorators: `@service declare foo: Foo`.
      '@typescript-eslint/no-extraneous-class': 'off',
    },
  },
  inEmber(ember.configs.base),
  ...[ember.configs.gts, emberTemplates].flat().map(config => ({
    ...config,
    files: [`${EMBER}/**/*.gts`],
  })),
  {
    files: [`${EMBER}/**/*.{ts,gts}`],
    languageOptions: {
      parser: ember.parser,
      parserOptions: { projectService: false, extraFileExtensions: ['.gts'] },
      globals: globals.browser,
    },
  },
  {
    files: ['app/stories/**/*.gts'],
    rules: {
      // A story gives its example a size and a place. These styles are not part of the app.
      'ember/template-no-inline-styles': 'off',
      'ember/template-no-forbidden-elements': ['error', ['html', 'meta', 'script']],
    },
  },
  {
    files: ['server/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: {
      // The server looks for control characters in a path, a URL and a text, to refuse them.
      'no-control-regex': 'off',
    },
  },
  {
    files: ['**/*.{mjs,cjs,js}'],
    languageOptions: { globals: globals.node },
  },
  {
    // The host app, and the Playwright scripts: a callback of `evaluate` runs in the page.
    files: ['packages/engine/host/{app/**/*.js,test.mjs}', 'e2e/*.cjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    // CommonJS: the config files of testem and ember-cli, and the scripts of e2e.
    files: ['**/*.cjs'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
)
