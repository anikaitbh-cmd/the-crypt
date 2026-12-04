// @vitest-environment node
/**
 * Static source and build checks for Witness.
 *
 * The build goes to a temp directory, so it never touches apps/witness/dist
 * (which the Playwright tests use).
 *
 * **Validates: Requirements 1.7, 9.10, 11.1, 11.3, 11.4, 13.3, 13.6, 13.8**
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

describe('source scan under apps/witness/src', () => {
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
    outDir = mkdtempSync(join(tmpdir(), 'witness-build-'));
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

  it('has the title "Calculator" and no manifest link', () => {
    expect(/<title>([^<]*)<\/title>/.exec(html)?.[1]).toBe('Calculator');
    expect(html).not.toMatch(/manifest/i);
    expect(builtFiles.some((file) => /manifest/i.test(file))).toBe(false);
  });

  it('has no "Witness" in the html', () => {
    expect(html).not.toMatch(/witness/i);
  });

  it('has no "witness" in built file names', () => {
    const names = builtFiles.map((file) => relative(outDir, file));
    expect(names.filter((name) => /witness/i.test(name))).toEqual([]);
  });

  it('has no "witness" anywhere in the JS and CSS bundles', () => {
    const bundles = builtFiles.filter((file) => file.endsWith('.js') || file.endsWith('.css'));
    expect(bundles.length).toBeGreaterThan(0);
    for (const file of bundles) {
      const text = readFileSync(file, 'utf8');
      const leftovers = [...text.matchAll(/.{0,30}witness.{0,30}/gi)].map((m) => m[0]);
      expect(leftovers, relative(outDir, file)).toEqual([]);
    }
  });
  it('has no "fetch(" call in the JS bundles', () => {
    const bundles = builtFiles.filter((file) => file.endsWith('.js'));
    expect(bundles.length).toBeGreaterThan(0);
    for (const file of bundles) {
      expect(readFileSync(file, 'utf8'), relative(outDir, file)).not.toContain('fetch(');
    }
  });
});
