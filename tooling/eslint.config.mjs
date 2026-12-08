import js from '@eslint/js';
import react from 'eslint-plugin-react';
import hooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default [
  // frontend/src/vendor — сторонний код без изменений (см. README.md там же).
  { ignores: ['**/node_modules/**', '**/dist/**', 'frontend/src/vendor/**'] },
  {
    files: [
      'frontend/src/**/*.{js,jsx,mjs}',
      'frontend/vite.config.js',
      'tooling/eslint.config.mjs',
      'eslint.config.mjs',
    ],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: { react, 'react-hooks': hooks },
    settings: { react: { version: '18.3' } },
    rules: {
      ...js.configs.recommended.rules,
      'react/jsx-uses-react': 'error',
      'react/jsx-uses-vars': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    files: ['frontend/src/**/*.jsx', 'frontend/src/**/use*.mjs'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/horeca-client*',
                '**/horeca-transport*',
                '**/api/registry.mjs',
                '**/api/demo.mjs',
              ],
              message:
                'Экраны вызывают API ЛК, а не платформу УД или внутренние обработчики эмулятора.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'Сетевые запросы проходят через транспорт API ЛК.' },
        { name: 'XMLHttpRequest', message: 'Используйте транспорт API ЛК.' },
      ],
    },
  },
];
