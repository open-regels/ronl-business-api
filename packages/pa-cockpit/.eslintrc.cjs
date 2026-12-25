module.exports = {
  root: true,
  env: { browser: true, es2020: true },
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'plugin:react-hooks/recommended',
  ],
  ignorePatterns: ['dist', '.eslintrc.cjs'],
  parser: '@typescript-eslint/parser',
  plugins: ['react-refresh'],
  rules: {
    // The addresses come from config.js at start-up (#552), never from the build:
    // an inlined address would pin the bundle to one environment. Read them
    // with getConfig() (frontend) or getPaCockpitApiUrl() (pa-cockpit).
    'no-restricted-syntax': [
      'error',
      {
        selector:
          "MemberExpression[object.type='MemberExpression'][object.object.type='MetaProperty'][property.name=/^VITE_(API_URL|KEYCLOAK_URL|LDE_API_URL|OPERATON_URL)$/]",
        message: 'Read the address from config.js at start-up (#552), not from import.meta.env.',
      },
    ],
    'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/no-unused-vars': [
      'warn',
      { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
    ],
  },
};
