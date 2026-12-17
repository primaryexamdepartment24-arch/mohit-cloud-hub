import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(scriptDir, '..');
const whitelist = Object.freeze([
  'index.html', 'backup-v2-constants.js', '_headers', 'manifest.webmanifest', 'sw.js',
  'icon.svg', 'icon-192.png', 'icon-512.png',
]);
const requiredVars = Object.freeze([
  'KVS_STAGING_FIREBASE_API_KEY',
  'KVS_STAGING_FIREBASE_AUTH_DOMAIN',
  'KVS_STAGING_FIREBASE_PROJECT_ID',
  'KVS_STAGING_FIREBASE_STORAGE_BUCKET',
  'KVS_STAGING_FIREBASE_MESSAGING_SENDER_ID',
  'KVS_STAGING_FIREBASE_APP_ID',
  'KVS_STAGING_GOOGLE_OAUTH_CLIENT_ID',
  'KVS_STAGING_GOOGLE_PICKER_API_KEY',
  'NODE_VERSION',
]);

function requiredValue(env, key) {
  const value = typeof env[key] === 'string' ? env[key].trim() : '';
  if (!value) throw new Error(`Staging build aborted: missing required variable ${key}.`);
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
    throw new Error('KVS_STAGING_FIREBASE_AUTH_DOMAIN must be a Firebase auth domain.');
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
  const configuredNodeMajor = Number(values.NODE_VERSION.split('.')[0]);
  const runningNodeMajor = Number(process.versions.node.split('.')[0]);
  if (!Number.isInteger(configuredNodeMajor) || configuredNodeMajor !== runningNodeMajor) {
    throw new Error(`NODE_VERSION (${values.NODE_VERSION}) does not match build runtime major ${runningNodeMajor}.`);
  }
  const pagesUrlInput = typeof env.CF_PAGES_URL === 'string' && env.CF_PAGES_URL.trim()
    ? env.CF_PAGES_URL.trim() : 'https://kvs-samadhan-staging.pages.dev';
  let stagingSiteUrl;
  try {
    const parsedPagesUrl = new URL(pagesUrlInput);
    if (parsedPagesUrl.protocol !== 'https:' || !parsedPagesUrl.hostname.endsWith('.pages.dev') ||
        parsedPagesUrl.username || parsedPagesUrl.password || parsedPagesUrl.search || parsedPagesUrl.hash) {
      throw new Error('invalid');
    }
    stagingSiteUrl = `${parsedPagesUrl.origin}/`;
  } catch {
    throw new Error('CF_PAGES_URL must be a valid HTTPS Cloudflare Pages origin.');
  }
  const adminUid = typeof env.KVS_STAGING_ADMIN_UID === 'string'
    ? env.KVS_STAGING_ADMIN_UID.trim() : '';
  if (adminUid && (adminUid.length > 128 || adminUid === 'mOg50zvwuFSDOldEtBM8AtwNhdB3')) {
    throw new Error('KVS_STAGING_ADMIN_UID is invalid or matches the Production Admin UID.');
  }
  return { ...values, KVS_STAGING_ADMIN_UID: adminUid, CF_PAGES_URL: stagingSiteUrl };
}

function allMatches(source, pattern) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  return [...source.matchAll(new RegExp(pattern.source, flags))];
}

function transformHtml(sourceHtml, envValues) {
  let html = sourceHtml;
  const originalValues = [];
  const mappings = [
    ['Firebase apiKey', /(^\s*apiKey\s*:\s*)(["'])([^"'\r\n]+)\2/m, envValues.KVS_STAGING_FIREBASE_API_KEY],
    ['Firebase authDomain', /(^\s*authDomain\s*:\s*)(["'])([^"'\r\n]+)\2/m, envValues.KVS_STAGING_FIREBASE_AUTH_DOMAIN],
    ['Firebase projectId', /(^\s*projectId\s*:\s*)(["'])([^"'\r\n]+)\2/m, envValues.KVS_STAGING_FIREBASE_PROJECT_ID],
    ['Firebase storageBucket', /(^\s*storageBucket\s*:\s*)(["'])([^"'\r\n]+)\2/m, envValues.KVS_STAGING_FIREBASE_STORAGE_BUCKET],
    ['Firebase messagingSenderId', /(^\s*messagingSenderId\s*:\s*)(["'])([^"'\r\n]+)\2/m, envValues.KVS_STAGING_FIREBASE_MESSAGING_SENDER_ID],
    ['Firebase appId', /(^\s*appId\s*:\s*)(["'])([^"'\r\n]+)\2/m, envValues.KVS_STAGING_FIREBASE_APP_ID],
    ['Admin UID', /(^\s*const\s+ADMIN_UID\s*=\s*)(["'])([^"'\r\n]*)\2/m, envValues.KVS_STAGING_ADMIN_UID],
    ['Drive OAuth client ID', /(^\s*const\s+DRIVE_OAUTH_CLIENT_ID\s*=\s*)(["'])([^"'\r\n]+)\2/m, envValues.KVS_STAGING_GOOGLE_OAUTH_CLIENT_ID],
    ['Google Picker developer key', /(\.setDeveloperKey\(\s*)(["'])([^"'\r\n]+)(\2\s*\))/m, envValues.KVS_STAGING_GOOGLE_PICKER_API_KEY],
    ['Production GitHub Pages self-link', /(href\s*=\s*)(["'])(https:\/\/primaryexamdepartment24-arch\.github\.io\/mohit-cloud-hub\/)(\2)/i, envValues.CF_PAGES_URL],
  ];

  for (const [label, pattern, value] of mappings) {
    const matches = allMatches(html, pattern);
    if (matches.length !== 1) {
      throw new Error(`Expected exactly one ${label} in source index.html; found ${matches.length}.`);
    }
    const [fullMatch, prefix, quote, originalValue, suffix = ''] = matches[0];
    if (!originalValue) throw new Error(`Source ${label} is empty; refusing staging transformation.`);
    html = html.replace(fullMatch, `${prefix}${quote}${value}${suffix || quote}`);
    originalValues.push(originalValue);
  }

  const measurementPattern = /^\s*measurementId\s*:\s*["'][^"']+["']\s*,?\s*\r?\n/m;
  const measurementMatches = allMatches(html, measurementPattern);
  if (measurementMatches.length > 1) {
    throw new Error('Multiple Firebase measurementId entries found; refusing staging transformation.');
  }
  if (measurementMatches.length === 1) {
    originalValues.push(measurementMatches[0][0].match(/["']([^"']+)["']/)?.[1] || '');
    html = html.replace(measurementPattern, '');
  }

  for (const value of originalValues) {
    if (value && html.includes(value)) {
      throw new Error('A Production Firebase/OAuth value remains in generated staging HTML.');
    }
  }
  const required = [
    envValues.KVS_STAGING_FIREBASE_API_KEY,
    envValues.KVS_STAGING_FIREBASE_AUTH_DOMAIN,
    envValues.KVS_STAGING_FIREBASE_PROJECT_ID,
    envValues.KVS_STAGING_FIREBASE_STORAGE_BUCKET,
    envValues.KVS_STAGING_FIREBASE_MESSAGING_SENDER_ID,
    envValues.KVS_STAGING_FIREBASE_APP_ID,
    envValues.KVS_STAGING_GOOGLE_OAUTH_CLIENT_ID,
    envValues.KVS_STAGING_GOOGLE_PICKER_API_KEY,
  ];
  for (const value of required) {
    if (!html.includes(value)) throw new Error('A required staging configuration value is absent from generated HTML.');
  }
  if (!/const\s+ADMIN_UID\s*=\s*""/.test(html) && envValues.KVS_STAGING_ADMIN_UID === '') {
    throw new Error('Staging Admin UID did not fail closed to an empty value.');
  }
  if (envValues.KVS_STAGING_ADMIN_UID && !new RegExp(`const\\s+ADMIN_UID\\s*=\\s*\"${envValues.KVS_STAGING_ADMIN_UID}\"`).test(html)) {
    throw new Error('Staging Admin UID was not injected into the application.');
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
  let output = source.replace(prefixPattern, `5¦º#yËHwj.¶­