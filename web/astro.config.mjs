// @ts-check
import { defineConfig } from 'astro/config';

// https://astro.build/config
export default defineConfig({
  vite: {
    // Old phones can't parse newer syntax such as `?.`, and the dev server leaves it in by default.
    oxc: { target: 'es2019' },
    optimizeDeps: { rolldownOptions: { transform: { target: 'es2019' } } },
    build: { target: 'es2019' },
  },
});
