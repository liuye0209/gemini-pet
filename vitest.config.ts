import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@gemini-pet/core': path.join(__dirname, 'packages/core/src/index.ts'),
      '@gemini-pet/ui': path.join(__dirname, 'packages/ui/src/index.ts'),
      '@gemini-pet/plugin-sdk': path.join(__dirname, 'packages/plugin-sdk/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/tests/**/*.test.ts'],
  },
});
