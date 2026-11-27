import { configDefaults, defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  define: {
    'process.env.NODE_ENV': '"test"',
  },
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    // Тести оригінального веб-проєкту OVID (воркер, платформні адаптери, його версії компонентів і китайська
    // локаль) лежать у цій теці, але до настільної програми не стосуються й не потрапляють у репозиторій (.gitignore).
    exclude: [
      ...configDefaults.exclude,
      'tests/unit/worker/**',
      'tests/unit/platform/**',
      'tests/unit/i18n.test.ts',
      'tests/unit/components/BookShelf.test.tsx',
      'tests/unit/components/ErrorBoundary.test.tsx',
      'tests/unit/components/OnboardingTooltip.test.tsx',
    ],
    setupFiles: ['tests/setup.ts'],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
});
