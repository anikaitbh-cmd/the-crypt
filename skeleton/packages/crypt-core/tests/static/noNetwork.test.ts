// @vitest-environment node
/**
 * Static no-network checks.
 *
 * S1: source grep over src/ and tests/ for forbidden network APIs and URLs.
 * S2: build crypt-core's own code (dependencies external) into a temp dir and
 *     scan the emitted JS/CSS for remote resource URLs.
 *
 * **Validates: Requirements 7.1, 7.2, 7.3**
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, describe, expect, it } from 'vitest';

const packageRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..');

const FORBIDDEN =
  /(fetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|@import\s+url|https?:\/\/)/;
const W3C_NAMESPACE = /http:\/\/www\.w3\.org\/[^\s'"`<>)]*/g;

/** Returns the forbidden match on a line, ignoring w3.org namespace URIs. */
export function findViolation(line: string): string | null {
  const cleaned = line.replace(W3C_NAMESPACE, '');
  const match = FORBIDDEN.exec(cleaned);
  return match ? match[0] : null;
}

function listFiles(dir: string, extensions: string[]): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      found.push(...listFiles(full, extensions));
    } else if (extensions.some((ext) => name.endsWith(ext))) {
      found.push(full);
    }
  }
  return found;
}

function scan(files: string[]): string[] {
  const hits: string[] = [];
  for (const file of files) {
    readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .forEach((line, index) => {
        const hit = findViolation(line);
        if (hit) hits.push(`${relative(packageRoot, file)}:${index + 1}: ${hit}`);
      });
  }
  return hits;
}

/** Fixtures that stub forbidden APIs by name, and this file itself. */
function isExempt(file: string): boolean {
  const rel = relative(packageRoot, file).split(sep).join('/');
  return /^tests\/fixtures\/jsdomNetwork[^/]*$/.test(rel) || rel === 'tests/static/noNetwork.test.ts';
}

describe('S1: source contains no network APIs or remote URLs', () => {
  it('matcher catches a seeded violation and ignores a w3.org namespace', () => {
    expect(findViolation("fetch('x')")).toBe('fetch(');
    expect(findViolation('new WebSocket(u)')).toBe('WebSocket');
    expect(findViolation('<img src="https://example.test/a.png">')).toBe('https://');
    expect(findViolation('@import url(x.css)')).toBe('@import url');
    expect(findViolation('xmlns="http://www.w3.org/2000/svg"')).toBeNull();
    // A w3.org URI does not hide another violation on the same line.
    expect(findViolation('http://www.w3.org/2000/svg fetch(a)')).toBe('fetch(');
  });

  it('src/ and tests/ have zero matches', () => {
    const files = [
      ...listFiles(join(packageRoot, 'src'), ['.ts', '.tsx']),
      ...listFiles(join(packageRoot, 'tests'), ['.ts', '.tsx']),
    ].filter((file) => !isExempt(file));
    expect(files.length).toBeGreaterThan(0);
    expect(scan(files)).toEqual([]);
  });
});

describe('S2: production bundle contains no remote resource URLs', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'crypt-core-bundle-'));
  afterAll(() => rmSync(outDir, { recursive: true, force: true }));

  it('emitted JS/CSS has zero matches', async () => {
    await build({
      root: packageRoot,
      configFile: false,
      logLevel: 'silent',
      build: {
        outDir,
        emptyOutDir: true,
        minify: false,
        lib: { entry: resolve(packageRoot, 'src/index.ts'), formats: ['es'], fileName: 'crypt-core' },
        rollupOptions: { external: [/^react(\/.*)?$/, /^react-dom(\/.*)?$/, /^idb$/] },
      },
    });

    const emitted = listFiles(outDir, ['.js', '.mjs', '.css']);
    expect(emitted.length).toBeGreaterThan(0);

    const hits: string[] = [];
    for (const file of emitted) {
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .forEach((line, index) => {
          const cleaned = line.replace(W3C_NAMESPACE, '');
          // Protocol-relative URLs such as "//cdn.example" or url(//host/x).
          const protocolRelative = /(["'(=\s])\/\/[a-z0-9-]+\.[a-z]{2,}/i.exec(cleaned);
          const hit = findViolationNoApiNames(cleaned) ?? (protocolRelative ? protocolRelative[0] : null);
          if (hit) hits.push(`${relative(outDir, file)}:${index + 1}: ${hit.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  }, 120_000);
});

/** Bundle check covers URLs only; API names are already covered by S1 on source. */
function findViolationNoApiNames(line: string): string | null {
  const match = /(@import\s+url|https?:\/\/)/.exec(line);
  return match ? match[0] : null;
}
