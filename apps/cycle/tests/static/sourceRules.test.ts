// @vitest-environment node
/**
 * Static source and build checks for the Weather decoy app.
 *
 * The build goes to a temp directory, so it never touches apps/cycle/dist
 * (which the Playwright tests use).
 *
 * **Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.6, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 12.1, 14.6**
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const appRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const sourceRoot = join(appRoot, 'src');

function listFiles(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) found.push(...listFiles(full));
    else found.push(full);
  }
  return found;
}

/** Removes block and line comments so prose in comments is not flagged. */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

const FORBIDDEN_SOURCE: Array<[string, RegExp]> = [
  ['fetch', /\bfetch\b/],
  ['XMLHttpRequest', /XMLHttpRequest/],
  ['WebSocket', /WebSocket/],
  ['EventSource', /EventSource/],
  ['sendBeacon', /sendBeacon/],
  ['service worker', /serviceWorker/],
  ['idb import', /from\s+['"]idb['"]|require\(\s*['"]idb['"]/],
  ['crypto.subtle', /crypto\s*\.\s*subtle|\bsubtle\s*\./],
  [
    'analytics SDK',
    /mixpanel|segment|sentry|google-analytics|gtag|analytics|plausible|posthog|amplitude|hotjar/i,
  ],
  ['external URL', /https?:\/\/|@import\s+url|\/\/cdn\./i],
  ['remote @font-face', /@font-face/],
];

function violationsIn(files: string[]): string[] {
  const hits: string[] = [];
  for (const file of files) {
    if (!/\.(ts|tsx|css|html)$/.test(file)) continue;
    const text = stripComments(readFileSync(file, 'utf8'));
    for (const [label, pattern] of FORBIDDEN_SOURCE) {
      if (pattern.test(text)) hits.push(`${relative(appRoot, file)}: ${label}`);
    }
  }
  return hits;
}

describe('source scan under apps/cycle/src', () => {
  const files = listFiles(sourceRoot);

  it('scans real source files and no test files', () => {
    expect(files.length).toBeGreaterThan(10);
    expect(files.some((file) => /\.test\.|[\\/]tests[\\/]/.test(file))).toBe(false);
  });

  it('has no forbidden network APIs, service worker, idb, crypto.subtle, analytics or external URLs', () => {
    expect(violationsIn(files)).toEqual([]);
  });

  it('has an index.html without external script, image, link or font URLs', () => {
    const html = readFileSync(join(appRoot, 'index.html'), 'utf8');
    expect(html).not.toMatch(/(?:src|href)\s*=\s*["'](?:https?:)?\/\//i);
    expect(html).not.toMatch(/@font-face/);
    expect(html).not.toMatch(/rel\s*=\s*["']manifest["']/i);
  });
});

describe('built output', () => {
  let outDir = '';
  let html = '';
  let builtFiles: string[] = [];

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'cycle-build-'));
    // Vitest sets NODE_ENV=test, which would make React emit a development bundle
    // with absolute source paths. Build as `vite build` does for real.
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await build({
        configFile: join(appRoot, 'vite.config.ts'),
        mode: 'production',
        logLevel: 'silent',
        build: { outDir, emptyOutDir: true },
      });
    } finally {
      process.env.NODE_ENV = previousNodeEnv;
    }
    html = readFileSync(join(outDir, 'index.html'), 'utf8');
    builtFiles = listFiles(outDir);
  }, 120_000);

  afterAll(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  it('has the CSP tag with default-src self and connect-src none', () => {
    const tag = /<meta[^>]*http-equiv="Content-Security-Policy"[^>]*>/i.exec(html);
    expect(tag).not.toBeNull();
    const decoded = tag![0].replace(/&#39;|&apos;/g, "'");
    expect(decoded).toContain("default-src 'self'");
    expect(decoded).toContain("connect-src 'none'");
  });

  it('loads assets with relative URLs only', () => {
    const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]!);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url).toMatch(/^\.\/assets\//);
  });

  it('has the title "Weather", no manifest link and no modulepreload polyfill', () => {
    expect(/<title>([^<]*)<\/title>/.exec(html)?.[1]).toBe('Weather');
    expect(html).not.toMatch(/manifest/i);
    expect(builtFiles.some((file) => /manifest/i.test(file))).toBe(false);
    // The polyfill is the only part of Vite's preload helper that calls fetch().
    expect(html).not.toMatch(/rel="modulepreload-polyfill"/i);
    const bundles = builtFiles.filter((file) => file.endsWith('.js'));
    expect(bundles.length).toBeGreaterThan(0);
    for (const file of bundles) {
      const text = readFileSync(file, 'utf8');
      expect(text, relative(outDir, file)).not.toContain('fetch(');
      expect(text, relative(outDir, file)).not.toMatch(/relList\s*\.\s*supports\(\s*["']modulepreload/);
    }
  });

  it('has no "cycle", "period" or "menstrual" in any built file name', () => {
    const names = builtFiles.map((file) => relative(outDir, file));
    expect(names.filter((name) => /cycle|period|menstrual/i.test(name))).toEqual([]);
  });

  it('has no "cycle", "period" or "menstrual" in the content of any built file', () => {
    expect(builtFiles.some((file) => file.endsWith('.js'))).toBe(true);
    expect(builtFiles.some((file) => file.endsWith('.css'))).toBe(true);
    for (const file of builtFiles) {
      const text = readFileSync(file, 'utf8');
      const leftovers = [...text.matchAll(/.{0,30}(?:cycle|period|menstrual).{0,30}/gi)].map((m) => m[0]);
      expect(leftovers, relative(outDir, file)).toEqual([]);
    }
  });
});
