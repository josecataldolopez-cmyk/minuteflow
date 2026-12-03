import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': repoRoot
    }
  },
  test: {
    include: ['tests/e2e/**/*.e2e.{mjs,jsx}'],
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/e2e/setup.e2e.mjs', 'tests/e2e/fixtures/**'],
    environment: 'node',
    setupFiles: ['tests/e2e/setup.e2e.mjs'],
    globals: false
  }
});
