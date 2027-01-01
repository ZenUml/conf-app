#!/usr/bin/env node
// Seals E2E login state and reports before they become artifacts or cache
// entries, and opens them again. Usage and local setup: docs/ops/e2e-artifacts.md
//
//   require-key
//   seal  --out FILE [--optional] PATH...     tar.gz + AES-256-GCM
//   open  --out DIR FILE...
//   open-state --out DIR [--discard-unreadable] SEALED_DIR
//   check [--optional] [--state FILE_OR_DIR] PATH... fail when an upload holds login state
//
// Screenshots and video that a holder of no artifact key may open (spot checks):
//   keygen --private-key FILE --out PUBLIC_FILE   never replaces a private key
//   seal   --public-key FILE --out FILE PATH...   refuses all but png and webm
//   open   --private-key FILE --out DIR FILE...
import { execFileSync, spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, generateKeyPairSync, privateDecrypt, publicEncrypt, randomBytes, scryptSync } from 'node:crypto';
import { closeSync, createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';

const MAGIC = Buffer.from('E2ESEAL1');
const MEDIA_MAGIC = Buffer.from('E2EPUB01'); // magic, RSA-wrapped AES key, IV, ciphertext, tag
const MEDIA = { '.png': Buffer.from('89504e470d0a1a0a', 'hex'), '.webm': Buffer.from('1a45dfa3', 'hex') };
const SALT = 16, IV = 12, TAG = 16, HEADER = MAGIC.length + SALT + IV;
const KEYCHAIN_ITEM = 'conf-app-e2e-artifact-key';

function secret() {
  let value = process.env.E2E_ARTIFACT_KEY;
  if (value === undefined && process.platform === 'darwin') {
    try { value = execFileSync('security', ['find-generic-password', '-s', KEYCHAIN_ITEM, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
    catch { /* reported below */ }
  }
  if (!value || value.length < 32) throw new Error('E2E_ARTIFACT_KEY is missing or shorter than 32 characters. Runs from forks and from Dependabot do not receive it, so E2E that logs in cannot run there.');
  return value;
}
const derive = salt => scryptSync(secret(), salt, 32);

function isSealed(file, magic = MAGIC) {
  const head = Buffer.alloc(magic.length), handle = openSync(file, 'r');
  try { return readSync(handle, head, 0, head.length, 0) === head.length && head.equals(magic) && statSync(file).size > HEADER + TAG; }
  finally { closeSync(handle); }
}

// Extension and content must both say png or webm; links are refused.
function requireMedia(path) {
  const stat = lstatSync(path);
  if (stat.isDirectory()) return readdirSync(path).forEach(name => requireMedia(join(path, name)));
  const magic = MEDIA[extname(path)];
  if (!stat.isFile() || !magic || !readFileSync(path).subarray(0, magic.length).equals(magic)) throw new Error(`${path}: only png and webm files can be sealed to a public key`);
}

function keygen(privateFile, publicFile) {
  if (!existsSync(privateFile)) {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    mkdirSync(dirname(resolve(privateFile)), { recursive: true, mode: 0o700 });
    writeFileSync(privateFile, privateKey, { flag: 'wx', mode: 0o600 });
  }
  writeFileSync(publicFile, createPublicKey(readFileSync(privateFile)).export({ type: 'spki', format: 'pem' }));
  console.log(`Private key: ${privateFile}. Public key: ${publicFile}`);
}

async function seal(out, paths, optional, publicKey) {
  const present = paths.filter(existsSync);
  if (present.length < paths.length && !optional) throw new Error(`Nothing to seal at ${paths.filter(path => !existsSync(path)).join(', ')}`);
  if (!present.length) return console.log(`Nothing to seal at ${paths.join(', ')}`);
  if (publicKey) present.forEach(requireMedia);
  // The second header field: a salt for the shared key, or a fresh AES key wrapped for the private key.
  const iv = randomBytes(IV), aes = publicKey && randomBytes(32), salt = publicKey ? publicEncrypt({ key: readFileSync(publicKey), oaepHash: 'sha256' }, aes) : randomBytes(SALT);
  const cipher = createCipheriv('aes-256-gcm', aes || derive(salt), iv);
  mkdirSync(dirname(resolve(out)), { recursive: true });
  try {
    // A folder is stored by its content, a file by its name.
    const members = present.flatMap(path => statSync(path).isDirectory() ? ['-C', resolve(path), '.'] : ['-C', dirname(resolve(path)), basename(path)]);
    const tar = spawn('tar', ['-czf', '-', ...members], { stdio: ['ignore', 'pipe', 'inherit'] });
    const closed = once(tar, 'close');
    const target = createWriteStream(out);
    target.write(Buffer.concat([publicKey ? MEDIA_MAGIC : MAGIC, salt, iv]));
    await pipeline(tar.stdout, cipher, target, { end: false });
    const [code] = await closed;
    if (code !== 0) throw new Error(`tar exited ${code}`);
    target.end(cipher.getAuthTag());
    await once(target, 'close');
  } catch (error) { rmSync(out, { force: true }); throw error; }
  console.log(`Sealed ${present.join(', ')} as ${out}`);
}

async function open(file, out, privateKey) {
  const size = statSync(file).size, magic = privateKey ? MEDIA_MAGIC : MAGIC;
  if (!isSealed(file, magic)) throw new Error(`${file} is not a sealed file`);
  const damaged = () => new Error(`${file} cannot be opened: wrong key, or the file is damaged`);
  const rsa = privateKey && createPrivateKey(readFileSync(privateKey));
  const wrapped = rsa ? rsa.asymmetricKeyDetails.modulusLength / 8 : SALT;
  const start = magic.length + wrapped + IV, header = Buffer.alloc(start), tag = Buffer.alloc(TAG);
  if (size < start + TAG) throw damaged();
  const handle = openSync(file, 'r');
  readSync(handle, header, 0, start, 0); readSync(handle, tag, 0, TAG, size - TAG); closeSync(handle);
  const field = header.subarray(magic.length, magic.length + wrapped);
  let decipher;
  try { decipher = createDecipheriv('aes-256-gcm', rsa ? privateDecrypt({ key: rsa, oaepHash: 'sha256' }, field) : derive(field), header.subarray(magic.length + wrapped)); }
  catch (error) { throw rsa ? damaged() : error; }
  decipher.setAuthTag(tag);
  const folder = mkdtempSync(join(tmpdir(), 'e2e-open-')), archive = join(folder, 'content.tgz');
  try {
    // Extract only after the whole file has passed authentication.
    try { await pipeline(createReadStream(file, { start, end: size - TAG - 1 }), decipher, createWriteStream(archive, { mode: 0o600 })); }
    catch { throw damaged(); }
    mkdirSync(out, { recursive: true });
    execFileSync('tar', ['-xzf', archive, '-C', out], { stdio: ['ignore', 'inherit', 'inherit'] });
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

const files = path => statSync(path).isDirectory() ? readdirSync(path).flatMap(name => files(join(path, name))) : [path];
const stateFiles = path => !existsSync(path) ? [] : statSync(path).isDirectory() ? readdirSync(path).filter(name => /^auth-state-.*\.json$/.test(name)).map(name => join(path, name)) : [path];
const cookieValues = file => (JSON.parse(readFileSync(file, 'utf8')).cookies ?? []).map(cookie => cookie.value).filter(value => value?.length >= 20);

async function openState(folder, out, discard) {
  const found = existsSync(folder) ? files(folder) : [];
  if (!found.length) return console.log('No saved login state; the tests log in themselves.');
  if (!found.every(file => isSealed(file))) throw new Error('The login state is not sealed. It comes from an older workflow version: update the branch from main and run again.');
  for (const file of found) {
    try { await open(file, out); }
    catch (error) {
      if (!discard) throw error;
      rmSync(file, { force: true });
      console.log('The cached login state cannot be opened with the current key; logging in again.');
    }
  }
  if (process.env.GITHUB_ACTIONS !== 'true' || !existsSync(out)) return;
  // The runner consumes these commands and hides the values in the rest of the log.
  for (const file of stateFiles(out)) for (const value of cookieValues(file)) console.log(`::add-mask::${value}`);
}

const ARCHIVE = [[0x50, 0x4b], [0x1f, 0x8b], [0x42, 0x5a, 0x68], [0x28, 0xb5, 0x2f, 0xfd], [0xfd, 0x37, 0x7a]];
const PATTERNS = {
  'a session cookie': /[\w.-]*session[._-]?token["'\\]*\s*[=:,]/i,
  'saved browser cookies': /"httpOnly"\s*:|"cookies"\s*:\s*\[\s*\{/,
  'a cookie header': /\b(?:set-)?cookie["'\\]*\s*[:=,]\s*(?:["'\\]*value["'\\]*\s*:\s*)?["'\\]*[\w.%-]+=/i,
  'an authorization header': /\bauthorization["'\\]*\s*[:=,]\s*(?:["'\\]*value["'\\]*\s*:\s*)?["'\\]*(?:bearer|basic|jwt)\s+[\w.~+/=-]{8,}/i,
  'an embedded archive': /data:application\/(?:zip|gzip|x-zip-compressed)[^,]{0,40};base64,/i,
  'a signed token': /eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/,
};

function check(paths, states, optional) {
  const known = [['the account password', process.env.ZENUML_STAGE_PASSWORD], ['the one-time-code seed', process.env.ATLASSIAN_OTP], ['the artifact key', process.env.E2E_ARTIFACT_KEY],
    ...states.flatMap(stateFiles).flatMap(cookieValues).map(value => ['a saved cookie value', value])]
    .filter(([, value]) => value)
    .flatMap(([label, value]) => [...new Set([value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1)])].map(form => [label, form]));
  const problems = [];
  let count = 0;
  for (const path of paths) {
    if (!existsSync(path)) { if (!optional) problems.push(`${path}: missing`); continue; }
    for (const file of files(path)) {
      count++;
      if (isSealed(file) || isSealed(file, MEDIA_MAGIC)) continue;
      const bytes = readFileSync(file);
      if (ARCHIVE.some(magic => magic.every((byte, index) => bytes[index] === byte))) { problems.push(`${file}: a compressed file cannot be inspected; seal it`); continue; }
      const text = bytes.toString('latin1');
      const found = new Set([...known.filter(([, value]) => bytes.includes(value)).map(([label]) => label), ...Object.entries(PATTERNS).filter(([, pattern]) => pattern.test(text)).map(([label]) => label)]);
      if (found.size) problems.push(`${file}: contains ${[...found].join(', ')}`);
    }
  }
  if (problems.length) throw new Error(`Upload stopped.\n${problems.join('\n')}`);
  console.log(`Checked ${count} file(s): no login state.`);
}

async function main([command, ...rest]) {
  const options = { state: [] }, paths = [];
  for (let index = 0; index < rest.length; index++) {
    if (rest[index] === '--out') options.out = rest[++index];
    else if (rest[index] === '--state') options.state.push(rest[++index]);
    else if (rest[index] === '--public-key') options.publicKey = rest[++index];
    else if (rest[index] === '--private-key') options.privateKey = rest[++index];
    else if (rest[index] === '--optional') options.optional = true;
    else if (rest[index] === '--discard-unreadable') options.discard = true;
    else if (rest[index].startsWith('--')) throw new Error(`Unknown option ${rest[index]}`);
    else paths.push(rest[index]);
  }
  if (command === 'require-key') { secret(); return; }
  if (command === 'keygen' && options.privateKey && options.out) return keygen(options.privateKey, options.out);
  if (!paths.length || (command !== 'check' && !options.out)) throw new Error('Usage: e2e-artifact.mjs require-key | keygen | seal | open | open-state | check (see docs/ops/e2e-artifacts.md)');
  if (command === 'seal') return seal(options.out, paths, options.optional, options.publicKey);
  if (command === 'open') { for (const file of paths) await open(file, options.out, options.privateKey); return; }
  if (command === 'open-state') return openState(paths[0], options.out, options.discard);
  if (command === 'check') return check(paths, options.state, options.optional);
  throw new Error(`Unknown command ${command}`);
}

try { await main(process.argv.slice(2)); }
catch (error) {
  console.error(process.env.GITHUB_ACTIONS === 'true' ? `::error::${error.message.replaceAll('%', '%25').replaceAll('\n', '%0A')}` : error.message);
  process.exitCode = 1;
}
