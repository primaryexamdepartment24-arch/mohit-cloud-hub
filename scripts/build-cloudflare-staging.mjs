import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(scriptDir, '..');
const distDir = resolve(rootDir, 'dist');

const whitelist = Object.freeze([
  'index.html',
  '_headers',
  'manifest.webmanifest',
  'sw.js',
  'icon.svg',
  'icon-192.png',
  'icon-512.png',
]);

// Validate every source before touching the generated output directory.
// lstatSync deliberately rejects symlinks as well as missing/non-file assets.
for (const asset of whitelist) {
  const source = resolve(rootDir, asset);
  if (!existsSync(source) || !lstatSync(source).isFile()) {
    console.error(`[build-cloudflare-staging] FAIL: required regular source file missing: ${asset}`);
    process.exit(1);
  }
}

// Only the generated dist/ directory is removed and recreated.
rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

for (const asset of whitelist) {
  cpSync(resolve(rootDir, asset), resolve(distDir, asset));
}

// Fail closed: require exactly the seven named regular files, no directories or symlinks.
const entries = readdirSync(distDir, { withFileTypes: true });
const produced = entries.map((entry) => entry.name).sort();
const expected = [...whitelist].sort();

if (
  entries.length !== expected.length ||
  entries.some((entry) => !entry.isFile()) ||
  produced.some((name, index) => name !== expected[index])
) {
  console.error('[build-cloudflare-staging] FAIL: dist/ contents violated the whitelist', {
    expected,
    produced,
  });
  process.exit(1);
}

// Verify byte-for-byte parity, not merely matching file sizes.
for (const name of produced) {
  const sourceBytes = readFileSync(resolve(rootDir, name));
  const outputBytes = readFileSync(resolve(distDir, name));
  if (!sourceBytes.equals(outputBytes)) {
    console.error(`[build-cloudflare-staging] FAIL: byte mismatch for ${name}`);
    process.exit(1);
  }
  console.log(`  - ${name} (${statSync(resolve(distDir, name)).size} bytes)`);
}

console.log(`[build-cloudflare-staging] PASS: isolated dist/ contains exactly ${produced.length} whitelisted files.`);
