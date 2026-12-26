// Self-update for the single-file app: the .exe keeps a copy of the newest index.html from GitHub in the
// user-data folder and loads it instead of the built-in copy. The built-in copy is the fallback.
// The repository can be private: updates are then read through the GitHub API with a read-only key
// (fine-grained personal access token, Contents: read) that the user pastes into Settings. The key is
// kept in the user-data folder, encrypted with Windows' own protection when available.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REPO = 'fabianhotshotslewis-jpg/Prometheus-App';
const BRANCH = 'main';
const API_URL = `https://api.github.com/repos/${REPO}/contents/index.html?ref=${BRANCH}`;
const PUBLIC_URL = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/index.html`;
const REMOTE_URL = PUBLIC_URL; // kept for older callers
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function paths(userData, bundledDir) {
  const dir = path.join(userData, 'app-update');
  return { dir, file: path.join(dir, 'index.html'), meta: path.join(dir, 'meta.json'), bundled: path.join(bundledDir, 'index.html'), key: path.join(userData, 'update-key.bin') };
}

// ---- the read-only key -------------------------------------------------------------------------
function saveKey(userData, token, safeStorage) {
  const p = path.join(userData, 'update-key.bin');
  const t = String(token || '').trim();
  if (!t) { try { fs.rmSync(p, { force: true }); } catch (e) { /* ignore */ } return; }
  fs.mkdirSync(userData, { recursive: true });
  if (safeStorage && safeStorage.isEncryptionAvailable && safeStorage.isEncryptionAvailable()) fs.writeFileSync(p, Buffer.concat([Buffer.from('E1'), safeStorage.encryptString(t)]));
  else fs.writeFileSync(p, Buffer.concat([Buffer.from('P1'), Buffer.from(t, 'utf8')]));
}
function readKey(userData, safeStorage) {
  try {
    const b = fs.readFileSync(path.join(userData, 'update-key.bin'));
    const tag = b.subarray(0, 2).toString(); const body = b.subarray(2);
    if (tag === 'E1') return safeStorage.decryptString(body);
    if (tag === 'P1') return body.toString('utf8');
  } catch (e) { /* no key */ }
  return '';
}
const authHeaders = (key, raw) => ({ Authorization: 'Bearer ' + key, Accept: raw ? 'application/vnd.github.raw' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'PROMETHEUS-desktop' });

// Which html file to open: the cached update, unless the .exe itself was rebuilt since (then the built-in copy wins).
function pickPage(userData, bundledDir) {
  const p = paths(userData, bundledDir);
  try {
    if (fs.existsSync(p.file) && fs.existsSync(p.meta)) {
      const meta = JSON.parse(fs.readFileSync(p.meta, 'utf8'));
      const bundledHash = sha(fs.readFileSync(p.bundled));
      if (meta.shellHash === bundledHash && sha(fs.readFileSync(p.file)) === meta.hash) return { file: p.file, hash: meta.hash, cached: true };
    }
  } catch (e) { /* fall through to the built-in copy */ }
  try { return { file: p.bundled, hash: sha(fs.readFileSync(p.bundled)), cached: false }; } catch (e) { return { file: p.bundled, hash: '', cached: false }; }
}

function looksValid(text) {
  return text.length > 500000 && text.includes('PROMETHEUS') && text.trim().toLowerCase().startsWith('<!doctype html') && text.includes('</html>');
}
const buildOf = (text) => { const m = String(text).match(/<meta name="prom-build" content="([^"]+)"/); return m ? m[1] : ''; };

// Read the newest html: with the key through the API (works for a private repository), else the public link.
// With a key, a cheap metadata call first; the file is only downloaded when GitHub reports a different version.
async function fetchRemote(fetchFn, userData, bundledDir, safeStorage) {
  const key = readKey(userData, safeStorage);
  if (key) {
    const p = paths(userData, bundledDir);
    let meta = {}; try { meta = JSON.parse(fs.readFileSync(p.meta, 'utf8')); } catch (e) { /* none yet */ }
    const info = await fetchFn(API_URL, { headers: authHeaders(key, false) });
    if (info.status === 401 || info.status === 403) return { error: 'The update key was refused by GitHub (HTTP ' + info.status + '). Check that it has not expired and can read the repository.', keyProblem: true };
    if (info.status === 404) return { error: 'GitHub cannot find the repository with this key (HTTP 404). The key must be allowed to read ' + REPO + '.', keyProblem: true };
    if (!info.ok) return { error: 'HTTP ' + info.status };
    const j = await info.json();
    if (j && j.sha && j.sha === meta.remoteSha && fs.existsSync(p.file)) return { same: true, remoteSha: j.sha };
    const res = await fetchFn(API_URL, { headers: authHeaders(key, true) });
    if (!res.ok) return { error: 'HTTP ' + res.status };
    return { text: await res.text(), remoteSha: j && j.sha };
  }
  const res = await fetchFn(PUBLIC_URL + '?t=' + Date.now());
  if (res.status === 404) return { error: 'The repository is private, so updates need your read-only GitHub key (Settings → App updates).', keyProblem: true, needsKey: true };
  if (!res.ok) return { error: 'HTTP ' + res.status };
  return { text: await res.text() };
}

// Download the newest html; resolves { updated: bool, hash, build } and never throws.
async function checkForUpdate(fetchFn, userData, bundledDir, currentHash, safeStorage) {
  try {
    const r = await fetchRemote(fetchFn, userData, bundledDir, safeStorage);
    if (r.error) return { updated: false, error: r.error, needsKey: !!r.needsKey, keyProblem: !!r.keyProblem };
    if (r.same) return { updated: false, hash: currentHash };
    const text = r.text;
    if (!looksValid(text)) return { updated: false, error: 'downloaded file failed the sanity check' };
    const hash = sha(Buffer.from(text, 'utf8'));
    const p = paths(userData, bundledDir);
    if (hash === currentHash) {
      if (r.remoteSha) { try { const m = JSON.parse(fs.readFileSync(p.meta, 'utf8')); m.remoteSha = r.remoteSha; fs.writeFileSync(p.meta, JSON.stringify(m)); } catch (e) { /* built-in copy in use: remember nothing */ } }
      return { updated: false, hash, build: buildOf(text) };
    }
    fs.mkdirSync(p.dir, { recursive: true });
    const tmp = p.file + '.tmp';
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, p.file);
    fs.writeFileSync(p.meta, JSON.stringify({ hash, shellHash: sha(fs.readFileSync(p.bundled)), remoteSha: r.remoteSha || '', at: new Date().toISOString() }));
    return { updated: true, hash, build: buildOf(text) };
  } catch (e) { return { updated: false, error: String(e && e.message || e) }; }
}

// Test a key without saving it: can it read the repository's index.html?
async function testKey(fetchFn, token) {
  try {
    const r = await fetchFn(API_URL, { headers: authHeaders(String(token || '').trim(), false) });
    if (r.ok) { const j = await r.json(); return { ok: true, size: j && j.size }; }
    return { ok: false, status: r.status };
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
}

function clearCache(userData, bundledDir) { try { fs.rmSync(paths(userData, bundledDir).dir, { recursive: true, force: true }); } catch (e) { /* ignore */ } }

module.exports = { pickPage, checkForUpdate, clearCache, saveKey, readKey, testKey, REMOTE_URL, API_URL, REPO };
