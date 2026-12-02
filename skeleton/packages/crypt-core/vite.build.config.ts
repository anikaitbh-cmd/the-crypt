import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Library build: crypt-core's own code only; react, react-dom and idb stay external.
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    lib: { entry: resolve(import.meta.dirname, 'src/index.ts'), formats: ['es'], fileName: 'crypt-core' },
    rollupOptions: { external: [/^react(\/.*)?$/, /^react-dom(\/.*)?$/, /^idb$/] },
  },
});
