const { safeStorage, app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

function storePath() {
  return path.join(app.getPath('userData'), 'secure-kv.bin');
}

function readRaw() {
  const p = storePath();
  if (!fs.existsSync(p)) return {};
  try {
    const buf = fs.readFileSync(p);
    if (!safeStorage.isEncryptionAvailable()) return {};
    const plain = safeStorage.decryptString(buf);
    return JSON.parse(plain);
  } catch {
    return {};
  }
}

function writeRaw(obj) {
  const p = storePath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('OS keyring unavailable; refusing to store secrets in plaintext');
  }
  const buf = safeStorage.encryptString(JSON.stringify(obj));
  fs.writeFileSync(p, buf);
}

function getSecret(key) {
  return readRaw()[key] ?? null;
}

function setSecret(key, value) {
  const obj = readRaw();
  obj[key] = value;
  writeRaw(obj);
}

function deleteSecret(key) {
  const obj = readRaw();
  delete obj[key];
  writeRaw(obj);
}

function isAvailable() {
  return safeStorage.isEncryptionAvailable();
}

module.exports = { getSecret, setSecret, deleteSecret, isAvailable };
