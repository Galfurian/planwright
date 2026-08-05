import js from '@eslint/js';

// Plan 1 kept every src/*.js file free of `window`/`document` globals so an
// accidental DOM reference would lint clean instead of failing, enforcing
// the pure-core boundary. Plan 2 introduces two genuinely DOM-dependent
// source files (grid.js, app.js) plus one DOM-touching test file
// (grid.test.js, which builds real elements and dispatches real Events
// under jsdom) — browser globals are scoped to exactly those three, so the
// boundary still holds for editor.js, model.js, render.js, and every other
// test file. Note: the `// @vitest-environment jsdom` docblock in
// grid.test.js only affects Vitest's *runtime* environment for that file —
// it has no effect on ESLint's static global resolution, which is a
// separate, static-analysis-time concern this config block handles.
export default [
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
    },
  },
  {
    files: ['tests/**/*.js'],
    languageOptions: {
      globals: {
        describe: 'readonly',
        it: 'readonly',
        expect: 'readonly',
        vi: 'readonly',
        beforeEach: 'readonly',
      },
    },
  },
  {
    files: [
      'src/grid.js',
      'src/app.js',
      'src/file-io.js',
      'src/draft-store.js',
      'src/overmap-view.js',
      'tests/grid.test.js',
      'tests/grid-settings-dialog.test.js',
      'tests/file-io.test.js',
      'tests/confirm-dialog.test.js',
      'tests/draft-store.test.js',
      'tests/overmap-view.test.js',
    ],
    languageOptions: {
      globals: {
        window: 'readonly',
        document: 'readonly',
        Node: 'readonly',
        Event: 'readonly',
        HTMLElement: 'readonly',
        Element: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        DOMException: 'readonly',
        Blob: 'readonly',
        URL: 'readonly',
        File: 'readonly',
        FileReader: 'readonly',
        HTMLAnchorElement: 'readonly',
        localStorage: 'readonly',
        Storage: 'readonly',
        PointerEvent: 'readonly',
        MouseEvent: 'readonly',
        KeyboardEvent: 'readonly',
        WheelEvent: 'readonly',
      },
    },
  },
];
