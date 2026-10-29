// Next.js 16 has no `next lint`: ESLint runs directly with this flat config (npm run lint).
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const config = [
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-non-null-assertion': 'warn',
      'no-console': ['warn', { allow: ['warn', 'error', 'info'] }],
      // React Compiler advice (the app does not use the compiler): shown, not blocking
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/use-memo': 'warn',
      'react-hooks/purity': 'warn',
    },
  },
  { ignores: ['.next/**', '.next-*/**', 'out/**', 'coverage/**', 'next-env.d.ts', 'public/**'] },
];

export default config;
