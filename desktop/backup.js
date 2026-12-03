// Dated automatic backups into a folder the person chooses (e.g. inside Google Drive for desktop).
const fs = require('fs'), path = require('path');
const KEEP = 30;
const PATTERN = /^PROMETHEUS-backup-\d{4}-\d{2}-\d{2}_\d{4}(?:-\d+)?\.json$/;
function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}
function readConfig(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return {}; } }
function writeConfig(file, cfg) { fs.writeFileSync(file, JSON.stringify(cfg)); }
function listBackups(folder) {
  try {
    return fs.readdirSync(folder).filter((f) => PATTERN.test(f)).sort(); // names sort chronologically
  } catch (e) { return []; }
}
function writeBackup(folder, json, now) {
  if (!folder) return { ok: false, error: 'No backup folder chosen yet.' };
  fs.mkdirSync(folder, { recursive: true });
  let name = `PROMETHEUS-backup-${stamp(now || new Date())}.json`;
  let n = 1;
  while (fs.existsSync(path.join(folder, name))) { name = name.replace(/(-\d+)?\.json$/, `-${n++}.json`); }
  const tmp = path.join(folder, name + '.tmp');
  fs.writeFileSync(tmp, json);
  fs.renameSync(tmp, path.join(folder, name)); // never leaves a half-written file for Drive to upload
  const all = listBackups(folder);
  let removed = 0;
  while (all.length > KEEP) { try { fs.unlinkSync(path.join(folder, all.shift())); removed++; } catch (e) { break; } }
  return { ok: true, file: name, count: all.length, removed };
}
module.exports = { writeBackup, listBackups, readConfig, writeConfig, KEEP, PATTERN };
