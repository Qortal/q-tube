import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
    },
  },
  // Verbatim ports of Subscreen's data code: keep its source as is (see PORT-NOTES.md).
  {
    files: ['src/qt/lib/subscreen/**/*.ts'],
    rules: {
      'no-useless-assignment': 'off',
      'no-useless-escape': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
    },
  },
  // The port is heavy: outside it and screen mode, load it only through the lazy facade
  // (src/qt/lib/subscreen.ts). Types, constants, hash and ratingFormat stay importable.
  {
    files: ['**/*.{ts,tsx}'],
    ignores: ['src/qt/lib/subscreen/**', 'src/qt/screen/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/subscreen/utils/*',
                '!**/subscreen/utils/hash',
                '!**/subscreen/utils/ratingFormat',
              ],
              allowTypeImports: true,
              message:
                'The Subscreen port is loaded lazily: use the facade in src/qt/lib/subscreen.ts (or import type).',
            },
          ],
        },
      ],
    },
  }
);
