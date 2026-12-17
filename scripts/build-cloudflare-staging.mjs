import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, renameSync, rmSync, writeFileSync
} from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const whitelist = [
  'index.html', 'backup-v2-constants.js', '_headers', 'manifest.webmanifest',
  'sw.js', 'icon.svg', 'icon-192.png', 'icon-512.png'
];
const requiredVars = [
  'KVS_STAGING_FIREBASE_API_KEY',
  'KVS_STAGING_FIREBASE_AUTH_DOMAIN',
  'KVS_STAGING_FIREBASE_PROJECT_ID',
  'KVS_STAGING_FIREBASE_STORAGE_BUCKET',
  'KVS_STAGING_FIREBASE_MESSAGING_SENDER_ID',
  'KVS_STAGING_FIREBASE_APP_ID',
  'KVS_STAGING_GOOGLE_OAUTH_CLIENT_ID',
  'KVS_STAGING_GOOGLE_PICKER_API_KEY',
  'NODE_VERSION'
];

function allMatches(source, pattern) {
  const flags = pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g';
  return [...source.matchAll(new RegExp(pattern.source, flags))];
}

function requiredValue(env, key) {
  const value = typeof env[key] === 'string' ? env[key].trim() : '';
  if (!value) throw new Error('Missing required staging variable: ' + key);
  return value;
}

function validateEnvironment(env) {
  const values = Object.fromEntries(requiredVars.map(key => [key, requiredValue(env, key)]));
  if (!/^AIza[0-9A-Za-z_-]{35}$/.test(values.KVS_STAGING_FIREBASE_API_KEY)) {
    throw new Error('KVS_STAGING_FIREBASE_API_KEY is invalid.');
  }
  if (!/^AIza[0-9A-Za-z_-]{35}$/.test(values.KVS_STAGING_GOOGLE_PICKER_API_KEY)) {
    throw new Error('KVS_STAGING_GOOGLE_PICKER_API_KEY is invalid.');
  }
  if (!/^[a-z0-9][a-z0-9-]{4,28}[a-z0-9]$/.test(values.KVS_STAGING_FIREBASE_PROJECT_ID)) {
    throw new Error('KVS_STAGING_FIREBASE_PROJECT_ID is invalid.');
  }
  if (!/^[a-z0-9-]+\.firebaseapp\.com$/.test(values.KVS_STAGING_FIREBASE_AUTH_DOMAIN)) {
    throw new Error('KVS_STAGING_FIREBASE_AUTH_DOMAIN is invalid.');
  }
  if (!/^[a-z0-9-]+\.(?:firebasestorage\.app|appspot\.com)$/.test(values.KVS_STAGING_FIREBASE_STORAGE_BUCKET)) {
    throw new Error('KVS_STAGING_FIREBASE_STORAGE_BUCKET is invalid.');
  }
  if (!/^\d{6,20}$/.test(values.KVS_STAGING_FIREBASE_MESSAGING_SENDER_ID)) {
    throw new Error('KVS_STAGING_FIREBASE_MESSAGING_SENDER_ID is invalid.');
  }
  if (!/^1:\d{6,20}:web:[0-9a-f]+$/i.test(values.KVS_STAGING_FIREBASE_APP_ID)) {
    throw new Error('KVS_STAGING_FIREBASE_APP_ID is invalid.');
  }
  if (!/^\d{6,20}-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(values.KVS_STAGING_GOOGLE_OAUTH_CLIENT_ID)) {
    throw new Error('KVS_STAGING_GOOGLE_OAUTH_CLIENT_ID is invalid.');
  }
  const configuredMajor = Number(values.NODE_VERSION.split('.')[0]);
  const runningMajor = Number(process.versions.node.split('.')[0]);
  if (!Number.isInteger(configuredMajor) || configuredMajor !== runningMajor) {
    throw new Error('NODE_VERSION does not match the active Node runtime major version.');
  }

  const pagesInput = typeof env.CF_PAGES_URL === 'string' && env.CF_PAGES_URL.trim()
    ? env.CF_PAGES_URL.trim()
    : 'https://kvs-samadhan-staging.pages.dev';
  let pagesOrigin;
  try {
    const parsed = new URL(pagesInput);
    if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.pages.dev') ||
        parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('invalid');
    pagesOrigin = parsed.origin + '/';
  } catch {
    throw new Error('CF_PAGES_URL must be a valid HTTPS Cloudflare Pages origin.');
  }

  const adminUid = typeof env.KVS_STAGING_ADMIN_UID === 'string'
    ? env.KVS_STAGING_ADMIN_UID.trim() : '';
  if (adminUid && (!/^[A-Za-z0-9_-]{1,128}$/.test(adminUid) ||
      adminUid === 'mOg50zvwuFSDOldEtBM8AtwNhdB3')) {
    throw new Error('KVS_STAGING_ADMIN_UID is invalid or matches the Production Admin UID.');
  }
  return { ...values, KVS_STAGING_ADMIN_UID: adminUid, CF_PAGES_URL: pagesOrigin };
}

function replaceExactlyOnce(source, pattern, value, label) {
  const matches = allMatches(source, pattern);
  if (matches.length !== 1) {
    throw new Error('Expected exactly one ' + label + ' in source index.html; found ' + matches.length + '.');
  }
  const match = matches[0];
  const prefix = match[1];
  const quote = match[2];
  const original = match[3];
  const suffix = match[4] === undefined ? quote : match[4];
  if (!original) throw new Error('Source ' + label + ' is empty.');
  return {
    html: source.replace(match[0], prefix + quote + value + suffix),
    original
  };
}

function transformHtml(sourceHtml, values) {
  let html = sourceHtml;
  const productionValues = [];
  const mappings = [
    ['Firebase apiKey', /(^\s*apiKey\s*:\s*)(["'])([^"'\r\n]+)\2/m, values.KVS_STAGING_FIREBASE_API_KEY],
    ['Firebase authDomain', /(^\s*authDomain\s*:\s*)(["'])([^"'\r\n]+)\2/m, values.KVS_STAGING_FIREBASE_AUTH_DOMAIN],
    ['Firebase projectId', /(^\s*projectId\s*:\s*)(["'])([^"'\r\n]+)\2/m, values.KVS_STAGING_FIREBASE_PROJECT_ID],
    ['Firebase storageBucket', /(^\s*storageBucket\s*:\s*)(["'])([^"'\r\n]+)\2/m, values.KVS_STAGING_FIREBASE_STORAGE_BUCKET],
    ['Firebase messagingSenderId', /(^\s*messagingSenderId\s*:\s*)(["'])([^"'\r\n]+)\2/m, values.KVS_STAGING_FIREBASE_MESSAGING_SENDER_ID],
    ['Firebase appId', /(^\s*appId\s*:\s*)(["'])([^"'\r\n]+)\2/m, values.KVS_STAGING_FIREBASE_APP_ID],
    ['Admin UID', /(^\s*const\s+ADMIN_UID\s*=\s*)(["'])([^"'\r\n]*)\2/m, values.KVS_STAGING_ADMIN_UID],
    ['Drive OAuth client ID', /(^\s*const\s+DRIVE_OAUTH_CLIENT_ID\s*=\s*)(["'])([^"'\r\n]+)\2/m, values.KVS_STAGING_GOOGLE_OAUTH_CLIENT_ID],
    ['Google Picker developer key', /(\.setDeveloperKey\(\s*)(["'])([^"'\r\n]+)(\2\s*\))/m, values.KVS_STAGING_GOOGLE_PICKER_API_KEY],
    ['Production GitHub Pages self-link', /(href\s*=\s*)(["'])(https:\/\/primaryexamdepartment24-arch\.github\.io\/mohit-cloud-hub\/)(\2)/i, values.CF_PAGES_URL]
  ];

  for (const [label, pattern, value] of mappings) {
    const result = replaceExactlyOnce(html, pattern, value, label);
    html = result.html;
    productionValues.push(result.original);
  }

  const measurementPattern = /^\s*measurementId\s*:\s*["'][^"']+["']\s*,?\s*\r?\n/m;
  const measurementMatches = allMatches(html, measurementPattern);
  if (measurementMatches.length > 1) throw new Error('Multiple Firebase measurementId entries found.');
  if (measurementMatches.length === 1) {
    const valueMatch = measurementMatches[0][0].match(/["']([^"']+)["']/);
    if (valueMatch) productionValues.push(valueMatch[1]);
    html = html.replace(measurementMatches[0][0], '');
  }

  for (const oldValue of productionValues) {
    if (oldValue && html.includes(oldValue)) {
      throw new Error('A Production Firebase/OAuth value remains in generated staging HTML.');
    }
  }
  const requiredOutputValues = [
    values.KVS_STAGING_FIREBASE_API_KEY,
    values.KVS_STAGING_FIREBASE_AUTH_DOMAIN,
    values.KVS_STAGING_FIREBASE_PROJECT_ID,
    values.KVS_STAGING_FIREBASE_STORAGE_BUCKET,
    values.KVS_STAGING_FIREBASE_MESSAGING_SENDER_ID,
    values.KVS_STAGING_FIREBASE_APP_ID,
    values.KVS_STAGING_GOOGLE_OAUTH_CLIENT_ID,
    values.KVS_STAGING_GOOGLE_PICKER_API_KEY
  ];
  for (const value of requiredOutputValues) {
    if (!html.includes(value)) throw new Error('A required staging configuration value is absent from generated HTML.');
  }
  if (values.KVS_STAGING_ADMIN_UID === '' && !/const\s+ADMIN_UID\s*=\s*""/.test(html)) {
    throw new Error('Staging Admin UID did not fail closed to an empty value.');
  }
  if (values.KVS_STAGING_ADMIN_UID &&
      !new RegExp('const\\s+ADMIN_UID\\s*=\\s*"' + values.KVS_STAGING_ADMIN_UID + '"').test(html)) {
    throw new Error('Staging Admin UID was not injected.');
  }
  return html;
}

function transformServiceWorker(source, projectId) {
  const prefixPattern = /(const\s+CACHE_PREFIX\s*=\s*["'])mohit-cloud-hub-(\s*["'];)/;
  const namePattern = /(const\s+CACHE_NAME\s*=\s*["'])mohit-cloud-hub-([^"']+)(["'];)/;
  const prefixMatches = allMatches(source, prefixPattern);
  const nameMatches = allMatches(source, namePattern);
  if (prefixMatches.length !== 1 || nameMatches.length !== 1) {
    throw new Error('Expected exactly one Production Service Worker cache prefix and name.');
  }
  let output = source.replace(prefixPattern, '$1' + projectId + '-$2');
  output = output.replace(namePattern, '$1' + projectId + '-$2$3');
  if (output.includes('mohit-cloud-hub-') ||
      !output.includes('const CACHE_PREFIX = "' + projectId + '-"') ||
      !output.includes('const CACHE_NAME = "' + projectId + '-')) {
    throw new Error('Service Worker staging cache namespace validation failed.');
  }
  return output;
}

function ensureRegularSources(assetRoot) {
  for (const asset of whitelist) {
    const source = resolve(assetRoot, asset);
    if (!existsSync(source) || !lstatSync(source).isFile()) {
      throw new Error('Required regular source file missing: ' + asset);
    }
  }
}

function promoteDirectory(tempDir, finalDir) {
  const backupDir = finalDir + '.backup-' + process.pid + '-' + randomUUID();
  let movedOld = false;
  try {
    if (existsSync(finalDir)) {
      renameSync(finalDir, backupDir);
      movedOld = true;
    }
    renameSync(tempDir, finalDir);
  } catch (error) {
    if (movedOld && !existsSync(finalDir) && existsSync(backupDir)) {
      try {
        renameSync(backupDir, finalDir);
      } catch (rollbackError) {
        throw new Error('Staging promotion and rollback failed; preserved backup at ' +
          backupDir + '. Original error: ' + error.message + '; rollback error: ' + rollbackError.message);
      }
    }
    throw error;
  }
  if (movedOld) {
    try { rmSync(backupDir, { recursive: true, force: true }); }
    catch { console.warn('[build-cloudflare-staging] Previous dist backup retained at ' + backupDir + '.'); }
  }
}

export function runStagingBuild({
  env = process.env,
  sourceHtmlPath = resolve(rootDir, 'index.html'),
  finalDistDir = resolve(rootDir, 'dist'),
  assetRoot = dirname(sourceHtmlPath)
} = {}) {
  const values = validateEnvironment(env);
  ensureRegularSources(assetRoot);
  const originalHtml = readFileSync(sourceHtmlPath, 'utf8');
  const stagedHtml = transformHtml(originalHtml, values);
  if (readFileSync(sourceHtmlPath, 'utf8') !== originalHtml) {
    throw new Error('Source index.html changed during staging build preparation.');
  }

  const parentDir = dirname(finalDistDir);
  mkdirSync(parentDir, { recursive: true });
  const tempDir = mkdtempSync(join(parentDir, '.dist-staging-' + process.pid + '-'));
  try {
    for (const asset of whitelist) {
      if (asset === 'index.html') {
        writeFileSync(resolve(tempDir, asset), stagedHtml, 'utf8');
      } else if (asset === 'sw.js') {
        const worker = readFileSync(resolve(assetRoot, asset), 'utf8');
        writeFileSync(resolve(tempDir, asset),
          transformServiceWorker(worker, values.KVS_STAGING_FIREBASE_PROJECT_ID), 'utf8');
      } else {
        cpSync(resolve(assetRoot, asset), resolve(tempDir, asset));
      }
    }

    const entries = readdirSync(tempDir, { withFileTypes: true });
    const produced = entries.map(entry => entry.name).sort();
    const expected = [...whitelist].sort();
    if (entries.length !== expected.length ||
        entries.some(entry => !entry.isFile()) ||
        produced.some((name, index) => name !== expected[index])) {
      throw new Error('Generated staging dist contents violated the exact-file whitelist.');
    }

    const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
    for (const name of produced) {
      const sourceBytes = readFileSync(resolve(assetRoot, name));
      const outputBytes = readFileSync(resolve(tempDir, name));
      if (name === 'index.html') {
        if (outputBytes.toString('utf8') !== stagedHtml ||
            outputBytes.toString('utf8') === originalHtml) {
          throw new Error('Generated staging index.html validation failed.');
        }
      } else if (name === 'sw.js') {
        const worker = outputBytes.toString('utf8');
        if (worker.includes('mohit-cloud-hub-') ||
            !worker.includes('const CACHE_PREFIX = "' + values.KVS_STAGING_FIREBASE_PROJECT_ID + '-"') ||
            !worker.includes('const CACHE_NAME = "' + values.KVS_STAGING_FIREBASE_PROJECT_ID + '-')) {
          throw new Error('Generated staging Service Worker cache namespace validation failed.');
        }
      } else if (sha256(sourceBytes) !== sha256(outputBytes)) {
        throw new Error('SHA-256 parity mismatch for ' + name + '.');
      }
      if (!lstatSync(resolve(tempDir, name)).isFile()) {
        throw new Error('Generated asset is not a regular file: ' + name);
      }
    }
    if (readFileSync(sourceHtmlPath, 'utf8') !== originalHtml) {
      throw new Error('Source index.html changed before staging promotion.');
    }
    promoteDirectory(tempDir, finalDistDir);
    return {
      distIndexPath: resolve(finalDistDir, 'index.html'),
      fileCount: whitelist.length,
      bootstrapFailClosed: values.KVS_STAGING_ADMIN_UID === '',
      sourceUnchanged: readFileSync(sourceHtmlPath, 'utf8') === originalHtml
    };
  } catch (error) {
    if (existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true });
    throw error;
  }
}

const directRun = process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (directRun) {
  try {
    const result = runStagingBuild();
    console.log('[build-cloudflare-staging] PASS: ' + result.fileCount +
      ' whitelisted files; source unchanged; bootstrap fail-closed=' + result.bootstrapFailClosed + '.');
  } catch (error) {
    console.error('[build-cloudflare-staging] FAIL: ' + error.message);
    process.exitCode = 1;
  }
}
