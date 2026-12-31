// @ts-check
import { defineConfig } from 'astro/config';

// https://astro.build/config
export default defineConfig({
  // Lets phones open the app by a computer's name, such as `freshpi.local`, not only by its IP.
  server: {
    allowedHosts: ['.local'],
    port: Number(process.env.WEB_PORT ?? 4321), // different on the Pi, behind the forwarder
  },
  vite: {
    // Old phones can't parse newer syntax such as `?.`, and the dev server leaves it in by default.
    oxc: { target: 'es2019' },
    optimizeDeps: { rolldownOptions: { transform: { target: 'es2019' } } },
    build: { target: 'es2019' },
  },
});
