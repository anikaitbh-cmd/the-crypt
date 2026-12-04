import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vitest/config';

// Production only, so the dev server's hot module replacement (websocket + inline scripts) still works.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "connect-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: CONTENT_SECURITY_POLICY },
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

// Paths are anchored to this file, so the build lands in apps/witness/dist from any working directory.
const appRoot = import.meta.dirname;

export default defineConfig({
  root: appRoot,
  base: './',
  plugins: [react(), contentSecurityPolicy()],
  build: {
    outDir: resolve(appRoot, 'dist'),
    emptyOutDir: true,
    // The preload polyfill calls fetch() on same-origin links, which connect-src 'none' blocks.
    modulePreload: { polyfill: false },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/e2e/**'],
    isolate: true,
    testTimeout: 30_000,
  },
});
