import {
  cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync,
  renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(scriptDir, '..');
const distDir = resolve(rootDir, 'dist');
const stageDir = resolve(rootDir, `.dist-staging-${process.pid}`);
const previousDistDir = resolve(rootDir, `.dist-staging-previous-${process.pid}`);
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
  googleOAuthClientId: process.env.KVS_STAGING_GOOGLE_OAUTH_CLIENT_ID?.trim(),
  googlePickerApiKey: process.env.KVS_STAGING_GOOGLE_PICKER_API_KEY?.trim(),
  adminUid: process.env.KVS_STAGING_ADMIN_UID?.trim(),
};
const required = Object.entries(stagingConfig);
if (required.some(([, value]) => !value)) {
  fail('complete staging Firebase, Google OAuth, Picker, and Admin configuration is required.');
}
if (!/^AIza[0-9A-Za-z_-]{35}$/.test(stagingConfig.apiKey) ||
    !/^[a-z0-9-]+\.firebaseapp\.com$/.test(stagingConfig.authDomain) ||
    !/^[a-z0-9-]+$/.test(stagingConfig.projectId) ||
    !/^[a-z0-9-]+\.(?:appspot\.com|firebasestorage\.app)$/.test(stagingConfig.storageBucket) ||
    !/^\d{8,15}$/.test(stagingConfig.messagingSenderId) ||
    !new RegExp('^1:' + stagingConfig.messagingSenderId + ':web:[0-9a-f]+$', 'i').test(stagingConfig.appId)) {
  fail('one or more staging Firebase config values have an invalid format.');
}
if (!/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(stagingConfig.googleOAuthClientId) ||
    !/^AIza[0-9A-Za-z_-]{35}$/.test(stagingConfig.googlePickerApiKey) ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(stagingConfig.adminUid)) {
  fail('staging Google OAuth client, Picker API key, or Admin UID has an invalid format.');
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

const sourceServiceWorker = readFileSync(resolve(rootDir, 'sw.js'), 'utf8');
const serviceWorkerProjectMarkerCount = sourceServiceWorker.split('mohit-cloud-hub').length - 1;
if (serviceWorkerProjectMarkerCount !== 2) {
  fail('could not identify exactly two production cache namespace markers in sw.js.');
}
const stagedServiceWorker = sourceServiceWorker.replaceAll('mohit-cloud-hub', stagingConfig.projectId);

const sourceHtml = readFileSync(resolve(rootDir, 'index.html'), 'utf8');
const sourceFirebaseConfig = sourceHtml.match(/const\s+firebaseConfig\s*=\s*\{[\s\S]*?\}\s*;/)?.[0] ?? '';
const sourceApiKeys = [...sourceFirebaseConfig.matchAll(/\bapiKey\s*:\s*(["'])([^"'\r\n]+)\1/g)];
if (!sourceFirebaseConfig || sourceApiKeys.length !== 1 ||
    !/^AIza[0-9A-Za-z_-]{35}$/.test(sourceApiKeys[0][2]) ||
    stagingConfig.apiKey === sourceApiKeys[0][2]) {
  fail('source Firebase apiKey is missing/invalid or staging apiKey matches production.');
}
const sourceOAuthClientMatches = [...sourceHtml.matchAll(/const\s+DRIVE_OAUTH_CLIENT_ID\s*=\s*(["'])([^"'\r\n]+)\1\s*;/g)];
const sourceAdminUidMatches = [...sourceHtml.matchAll(/const\s+ADMIN_UID\s*=\s*(["'])([^"'\r\n]+)\1\s*;/g)];
const sourcePickerKeyMatches = [...sourceHtml.matchAll(/\.setDeveloperKey\(\s*(["'])([^"'\r\n]+)\1\s*\)/g)];
if (sourceOAuthClientMatches.length !== 1 || sourceAdminUidMatches.length !== 1 || sourcePickerKeyMatches.length !== 1) {
  fail('could not identify exactly one Google OAuth client, Admin UID, and Picker API key in source.');
}
const sourceOAuthClientId = sourceOAuthClientMatches[0][2];
const sourceAdminUid = sourceAdminUidMatches[0][2];
const sourcePickerApiKey = sourcePickerKeyMatches[0][2];
if (stagingConfig.googleOAuthClientId === sourceOAuthClientId ||
    stagingConfig.googlePickerApiKey === sourcePickerApiKey ||
    stagingConfig.adminUid === sourceAdminUid) {
  fail('staging Google OAuth, Picker API key, and Admin UID must be separate from production.');
}
let stagedHtml = sourceHtml.replace(
  /(const\s+firebaseConfig\s*=\s*\{)([\s\S]*?)(\}\s*;)/,
  (whole, open, body, close) => {
    let next = body;
    // Firebase Analytics is not used by this app; strip the production measurement ID.
    next = next.replace(/(?:,\s*measurementId\s*:\s*[\"'][^\"'\r\n]+[\"']|measurementId\s*:\s*[\"'][^\"'\r\n]+[\"']\s*,?)/g, '');
    for (const key of ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId']) {
      const value = stagingConfig[key];
      const pattern = new RegExp("(\\b" + key + "\\s*:\\s*)([\"'])([^\"'\\r\\n]+)(\\2)", "g");
      const found = [...next.matchAll(pattern)];
      if (found.length !== 1) fail('could not identify exactly one Firebase ' + key + ' in source config.');
      next = next.replace(pattern, (_match, prefix, quote) => prefix + quote + value + quote);
    }
    return open + next + close;
  }
);
stagedHtml = stagedHtml
  .replace(/(const\s+DRIVE_OAUTH_CLIENT_ID\s*=\s*)(["'])([^"'\r\n]+)(\2\s*;)/, (_m, prefix, quote) => prefix + quote + stagingConfig.googleOAuthClientId + quote + ';')
  .replace(/(const\s+ADMIN_UID\s*=\s*)(["'])([^"'\r\n]+)(\2\s*;)/, (_m, prefix, quote) => prefix + quote + stagingConfig.adminUid + quote + ';')
  .replace(/(\.setDeveloperKey\(\s*)(["'])([^"'\r\n]+)(\2\s*\))/, (_m, prefix, quote) => prefix + quote + stagingConfig.googlePickerApiKey + quote + ')');
stagedHtml = stagedHtml.replace(
  'https://primaryexamdepartment24-arch.github.io/mohit-cloud-hub/',
  'https://kvs-samadhan-staging.pages.dev/'
);
if (stagedHtml === sourceHtml ||
    Object.values(stagingConfig).some(value => !stagedHtml.includes(value)) ||
    stagedHtml.includes(sourceOAuthClientId) || stagedHtml.includes(sourcePickerApiKey) || stagedHtml.includes(sourceAdminUid)) {
  fail('staging Firebase/Google OAuth/Picker/Admin configuration substitution verification failed.');
}
const stagedFirebaseConfig = stagedHtml.match(/const\s+firebaseConfig\s*=\s*\{[\s\S]*?\}\s*;/)?.[0] ?? '';
const productionMarkers = [
  sourceApiKeys[0][2], sourceOAuthClientId, sourcePickerApiKey, sourceAdminUid,
  'mohit-cloud-hub', '572884166400', '1:572884166400:web:e7b98b87cce0bb921ff5e5',
  'G-DQNVHLFPQE',
];
if (!stagedFirebaseConfig || productionMarkers.some(marker => stagedFirebaseConfig.includes(marker))) {
  fail('production Firebase/Google identifiers remain in generated staging HTML.');
}

// Build and verify in a sibling temporary directory. Never remove an interrupted previous build.
rmSync(stageDir, { recursive: true, force: true });
if (existsSync(previousDistDir)) {
  fail('a previous dist backup exists; stop for manual recovery instead of deleting it.');
}
mkdirSync(stageDir, { recursive: true });
for (const asset of whitelist) {
  if (asset === 'index.html') writeFileSync(resolve(stageDir, asset), stagedHtml, 'utf8');
  else if (asset === 'sw.js') writeFileSync(resolve(stageDir, asset), stagedServiceWorker, 'utf8');
  else cpSync(resolve(rootDir, asset), resolve(stageDir, asset));
}

const entries = readdirSync(stageDir, { withFileTypes: true });
const produced = entries.map(entry => entry.name).sort();
const expected = [...whitelist].sort();
if (entries.length !== expected.length || entries.some(entry => !entry.isFile()) ||
    produced.some((name, index) => name !== expected[index])) {
  rmSync(stageDir, { recursive: true, force: true });
  fail('staging output contents violated the whitelist.');
}

// Full-output leak scan: inspect every generated file, including sw.js and static assets.
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
for (const name of produced) {
  const outputPath = resolve(stageDir, name);
  const outputBytes = readFileSync(outputPath);
  const outputText = outputBytes.toString('utf8');
  const leaked = productionMarkers.find(marker => outputText.includes(marker));
  if (leaked) {
    rmSync(stageDir, { recursive: true, force: true });
    fail('production identifier remains in dist candidate file: ' + name);
  }
  if (name === 'index.html') {
    const outputFirebaseConfig = outputText.match(/const\s+firebaseConfig\s*=\s*\{[\s\S]*?\}\s*;/)?.[0] ?? '';
    if (outputText !== stagedHtml || !outputFirebaseConfig ||
        Object.entries(stagingConfig).filter(([key]) => ['apiKey','authDomain','projectId','storageBucket','messagingSenderId','appId'].includes(key)).some(([, value]) => !outputFirebaseConfig.includes(value)) ||
        !outputText.includes(stagingConfig.googleOAuthClientId) ||
        !outputText.includes(stagingConfig.googlePickerApiKey) ||
        !outputText.includes(stagingConfig.adminUid)) {
      rmSync(stageDir, { recursive: true, force: true });
      fail('dist candidate index.html staging transformation verification failed.');
    }
  } else if (name === 'sw.js') {
    if (outputText !== stagedServiceWorker || outputText.includes('mohit-cloud-hub')) {
      rmSync(stageDir, { recursive: true, force: true });
      fail('dist candidate Service Worker staging cache namespace transformation failed.');
    }
  } else {
    const sourceBytes = readFileSync(resolve(rootDir, name));
    if (sha256(sourceBytes) !== sha256(outputBytes)) {
      rmSync(stageDir, { recursive: true, force: true });
      fail('SHA-256 parity mismatch for ' + name);
    }
  }
  console.log('  - ' + name + ' (' + statSync(outputPath).size + ' bytes)');
}

// Promote only after all checks pass. Roll back if the directory rename fails.
let movedPrevious = false;
try {
  if (existsSync(distDir)) {
    renameSync(distDir, previousDistDir);
    movedPrevious = true;
  }
  renameSync(stageDir, distDir);
  if (movedPrevious) rmSync(previousDistDir, { recursive: true, force: true });
} catch (error) {
  if (!existsSync(distDir) && movedPrevious && existsSync(previousDistDir)) renameSync(previousDistDir, distDir);
  rmSync(stageDir, { recursive: true, force: true });
  fail('could not safely promote verified staging output: ' + error.message);
}
console.log(`[build-cloudflare-staging] PASS: exactly ${produced.length} whitelisted files; staging Firebase, Google OAuth, Picker key, and Admin UID injected; six static assets SHA-256 identical; Service Worker cache namespace isolated.`);
