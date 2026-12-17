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

// Require a complete, separate Firebase staging configuration before touching dist/.
const stagingConfig = {
  apiKey: process.env.KVS_STAGING_FIREBASE_API_KEY?.trim(),
  authDomain: process.env.KVS_STAGING_FIREBASE_AUTH_DOMAIN?.trim(),
  projectId: process.env.KVS_STAGING_FIREBASE_PROJECT_ID?.trim(),
  storageBucket: process.env.KVS_STAGING_FIREBASE_STORAGE_BUCKET?.trim(),
  messagingSenderId: process.env.KVS_STAGING_FIREBASE_MESSAGING_SENDER_ID?.trim(),
  appId: process.env.KVS_STAGING_FIREBASE_APP_ID?.trim(),
};
const required = Object.entries(stagingConfig);
if (required.some(([, value]) => !value)) {
  fail('complete staging Firebase config is required (apiKey, authDomain, projectId, storageBucket, messagingSenderId, appId).');
}
if (!/^AIza[0-9A-Za-z_-]{35}$/.test(stagingConfig.apiKey) ||
    !/^[a-z0-9-]+\.firebaseapp\.com$/.test(stagingConfig.authDomain) ||
    !/^[a-z0-9-]+$/.test(stagingConfig.projectId) ||
    !/^[a-z0-9-]+\.(?:appspot\.com|firebasestorage\.app)$/.test(stagingConfig.storageBucket) ||
    !/^\d{8,15}$/.test(stagingConfig.messagingSenderId) ||
    !new RegExp('^1:' + stagingConfig.messagingSenderId + ':web:[0-9a-f]+$', 'i').test(stagingConfig.appId)) {
  fail('one or more staging Firebase config values have an invalid format.');
}
if (stagingConfig.projectId === 'mohit-cloud-hub' ||
    stagingConfig.authDomain === 'mohit-cloud-hub.firebaseapp.com' ||
    stagingConfig.storageBucket.startsWith('mohit-cloud-hub.') ||
    stagingConfig.messagingSenderId === '572884166400' ||
    stagingConfig.appId.startsWith('1:572884166400:')) {
  fail('staging Firebase config must not identify the production project.');
}

// Validate every source before touching generated output. lstat rejects symlinks.
for (const asset of whitelist) {
  const source = resolve(rootDir, asset);
  if (!existsSync(source) || !lstatSync(source).isFile()) {
    fail(`required regular source file missing: ${asset}`);
  }
}

const sourceHtml = readFileSync(resolve(rootDir, 'index.html'), 'utf8');
const sourceFirebaseConfig = sourceHtml.match(/const\\s+firebaseConfig\\s*=\\s*\\{[\\s\\S]*?\\}\\s*;/)?.[0] ?? '';
const sourceApiKeys = [...sourceFirebaseConfig.matchAll(/\\bapiKey\\s*:\\s*(["'])([^"'\\r\\n]+)\\1/g)];
if (!sourceFirebaseConfig || sourceApiKeys.length !== 1 ||
    !/^AIza[0-9A-Za-z_-]{35}$/.test(sourceApiKeys[0][2]) ||
    stagingConfig.apiKey === sourceApiKeys[0][2]) {
  fail('source Firebase apiKey is missing/invalid or staging apiKey matches production.');
}
const stagedHtml = sourceHtml.replace(
  /(const\s+firebaseConfig\s*=\s*\{)([\s\S]*?)(\}\s*;)/,
  (whole, open, body, close) => {
    let next = body;
    // Firebase Analytics is not used by this app; strip the production measurement ID.
    next = next.replace(/(?:,\s*measurementId\s*:\s*[\"'][^\"'\r\n]+[\"']|measurementId\s*:\s*[\"'][^\"'\r\n]+[\"']\s*,?)/g, '');
    for (const [key, value] of Object.entries(stagingConfig)) {
      const pattern = new RegExp("(\\b" + key + "\\s*:\\s*)([\"'])([^\"'\\r\\n]+)(\\2)", "g");
      const found = [...next.matchAll(pattern)];
      if (found.length !== 1) fail('could not identify exactly one Firebase ' + key + ' in source config.');
      next = next.replace(pattern, (_match, prefix, quote) => prefix + quote + value + quote);
    }
    return open + next + close;
  }
);
if (stagedHtml === sourceHtml ||
    Object.values(stagingConfig).some(value => !stagedHtml.includes(value))) {
  fail('staging Firebase config substitution verification failed.');
}
const productionMarkers = [
  'mohit-cloud-hub.firebaseapp.com', 'projectId: "mohit-cloud-hub"',
  'mohit-cloud-hub.firebasestorage.app', '572884166400',
  '1:572884166400:web:e7b98b87cce0bb921ff5e5',
];
const stagedFirebaseConfig = stagedHtml.match(/const\s+firebaseConfig\s*=\s*\{[\s\S]*?\}\s*;/)?.[0] ?? '';
if (!stagedFirebaseConfig || productionMarkers.some(marker => stagedFirebaseConfig.includes(marker)) ||
    stagedFirebaseConfig.includes('G-DQNVHLFPQE')) {
  fail('production Firebase identifiers remain in generated staging HTML.');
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
    const outputHtml = outputBytes.toString('utf8');
    const outputFirebaseConfig = outputHtml.match(/const\s+firebaseConfig\s*=\s*\{[\s\S]*?\}\s*;/)?.[0] ?? '';
    if (outputHtml !== stagedHtml || !outputFirebaseConfig ||
        Object.values(stagingConfig).some(value => !outputFirebaseConfig.includes(value)) ||
        productionMarkers.some(marker => outputFirebaseConfig.includes(marker)) ||
        outputFirebaseConfig.includes('G-DQNVHLFPQE')) {
      fail('dist/index.html staging transformation verification failed.');
    }
  } else if (sha256(sourceBytes) !== sha256(outputBytes)) {
    fail(`SHA-256 parity mismatch for ${name}`);
  }
  console.log(`  - ${name} (${statSync(resolve(distDir, name)).size} bytes)`);
}
console.log(`[build-cloudflare-staging] PASS: exactly ${produced.length} whitelisted files; complete isolated staging Firebase config injected; seven assets SHA-256 identical.`);
