import { defineConfig } from 'vite';

export default defineConfig({
  base: '/print-check/',
  build: { outDir: 'dist-web', emptyOutDir: true },
});
