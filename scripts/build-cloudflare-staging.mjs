import {
  cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(scriptDir, '..');
const distDir = resolve(rootDir, 'dist');
const whitelist = Object.freeze([
  'index.html', 'backup-v2-constants.js', '_headers', 'manifest.webmanifest', 'sw.js',
  'icon.svg', 'icon-192.png', 'icon-512.png',
]);
const fail = (message) => {
  console.error(`[build-cloudflare-staging] FAIL: ${message}`);
  process.exit(1);
};

// Validate the staging key before changing dist/. Never print the key.
const stagingApiKey = process.env.KVS_STAGING_FIREBASE_API_KEY?.trim();
if (!stagingApiKey || !/^AIza[0-9A-Za-z_-]{35}$/.test(stagingApiKey)) {
  fail('KVS_STAGING_FIREBASE_API_KEY is missing or invalid.');
}

// Validate every source before touching generated output. lstat rejects symlinks.
for (const asset of whitelist) {
  const source = resolve(rootDir, asset);
  if (!existsSync(source) || !lstatSync(source).isFile()) {
    fail(`required regular source file missing: ${asset}`);
  }
}

const sourceHtml = readFileSync(resolve(rootDir, 'index.html'), 'utf8');
const apiKeyPattern = /(\bapiKey\s*:\s*)(["'])([^"'\r\n]+)(\2)/g;
const matches = [...sourceHtml.matchAll(apiKeyPattern)];
if (matches.length !== 1 || !/^AIza[0-9A-Za-z_-]{35}$/.test(matches[0][3])) {
  fail('could not identify exactly one valid Firebase apiKey in source index.html.');
}
const productionApiKey = matches[0][3];
if (stagingApiKey === productionApiKey) {
  fail('staging API key must differ from the source production API key.');
}
const stagedHtml = sourceHtml.replace(apiKeyPattern, (_match, prefix, quote) =>
  `${prefix}${quote}${stagingApiKey}${quote}`);
if (stagedHtml === sourceHtml || !stagedHtml.includes(stagingApiKey) ||
    stagedHtml.includes(productionApiKey)) {
  fail('staging HTML API-key substitution verification failed.');
}

// Only generated dist/ is removed and recreated.
rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });
for (const asset of whitelist) {
  if (asset === 'index.html') {
    writeFileSync(resolve(distDir, asset), stagedHtml, 'utf8');
  } else {
    cpSync(resolve(rootDir, asset), resolve(distDir, asset));
  }
}

// Fail closed: exactly eight regular files, no directories or symlinks.
const entries = readdirSync(distDir, { withFileTypes: true });
const produced = entries.map((entry) => entry.name).sort();
const expected = [...whitelist].sort();
if (entries.length !== expected.length ||
    entries.some((entry) => !entry.isFile()) ||
    produced.some((name, index) => name !== expected[index])) {
  fail('dist/ contents violated the whitelist.');
}

// Verify intentional index transformation and SHA-256 parity for other assets.
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
for (const name of produced) {
  const sourceBytes = readFileSync(resolve(rootDir, name));
  const outputBytes = readFileSync(resolve(distDir, name));
  if (name === 'index.html') {
    if (outputBytes.toString('utf8') !== stagedHtml ||
        !outputBytes.toString('utf8').includes(stagingApiKey) ||
        outputBytes.toString('utf8').includes(productionApiKey)) {
      fail('dist/index.html staging transformation verification failed.');
    }
  } else if (sha256(sourceBytes) !== sha256(outputBytes)) {
    fail(`SHA-256 parity mismatch for ${name}`);
  }
  console.log(`  - ${name} (${statSync(resolve(distDir, name)).size} bytes)`);
}
console.log(`[build-cloudflare-staging] PASS: exactly ${produced.length} whitelisted files; staging key injected; seven assets SHA-256 identical.`);
