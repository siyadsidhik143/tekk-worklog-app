/**
 * secret-store.js — credential secret storage abstraction.
 *
 * Credential *metadata* (name, service, host…) is stored with normal records.
 * The password/secret value is NEVER written to IndexedDB or LocalStorage as
 * plain text. Two modes are supported:
 *
 *  - 'session'   (default) Secrets live in memory only and are lost on refresh.
 *                Persistence is effectively disabled.
 *  - 'encrypted' Secrets are encrypted with AES-GCM using a key derived from a
 *                user passphrase (PBKDF2, 250k iterations). The key is held in
 *                memory only while the vault is unlocked.
 *
 * Secrets are excluded from JSON backups, CSV exports, reports and logs.
 * To integrate a real password manager or backend vault later, implement the
 * same public methods (getSecret / setSecret / deleteSecret / status).
 */
OWT.secrets = (() => {
  const S = () => OWT.storage;
  const VAULT_META_ID = 'vault';
  const ITERATIONS = 250000;
  const memory = new Map();   // credentialId → secret (session cache)
  let key = null;             // CryptoKey while unlocked
  let vaultMeta = null;

  const supported = () => !!(window.crypto && crypto.subtle && window.TextEncoder);
  const enc = (s) => new TextEncoder().encode(s);
  const dec = (b) => new TextDecoder().decode(b);
  const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  async function loadMeta() {
    vaultMeta = await S().get('meta', VAULT_META_ID);
    return vaultMeta;
  }

  const mode = () => (vaultMeta ? 'encrypted' : 'session');
  const isUnlocked = () => !!key;

  async function deriveKey(passphrase, saltB64) {
    const base = await crypto.subtle.importKey('raw', enc(passphrase), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: fromB64(saltB64), iterations: ITERATIONS, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
    );
  }

  async function encrypt(plain) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc(plain));
    return { iv: toB64(iv), ct: toB64(ct) };
  }
  async function decrypt(rec, k = key) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(rec.iv) }, k, fromB64(rec.ct));
    return dec(pt);
  }

  /** Enable encrypted persistence. Existing session secrets are migrated into the vault. */
  async function setupVault(passphrase) {
    if (!supported()) throw new Error('Web Crypto is not available in this browser context.');
    if (!passphrase || passphrase.length < 8) throw new Error('Passphrase must be at least 8 characters.');
    const salt = toB64(crypto.getRandomValues(new Uint8Array(16)));
    key = await deriveKey(passphrase, salt);
    const verifier = await encrypt('owt-vault-ok');
    vaultMeta = { id: VAULT_META_ID, salt, verifier, createdAt: OWT.utils.nowIso() };
    await S().put('meta', vaultMeta);
    for (const [id, value] of memory) await S().put('secrets', { id, ...(await encrypt(value)) });
  }

  async function unlock(passphrase) {
    if (!vaultMeta) throw new Error('No vault has been set up.');
    const k = await deriveKey(passphrase, vaultMeta.salt);
    try {
      const v = await decrypt(vaultMeta.verifier, k);
      if (v !== 'owt-vault-ok') throw new Error();
    } catch (e) {
      throw new Error('Incorrect passphrase.');
    }
    key = k;
  }

  function lock() {
    key = null;
    memory.clear();
  }

  /** Disable persistence: wipe every stored secret and the vault. Session copies remain until refresh. */
  async function disablePersistence() {
    await S().clear('secrets');
    await S().remove('meta', VAULT_META_ID);
    vaultMeta = null;
    key = null;
  }

  /** 'available' | 'locked' | 'missing' */
  async function status(id) {
    if (memory.has(id)) return 'available';
    if (mode() === 'encrypted') {
      const rec = await S().get('secrets', id);
      if (!rec) return 'missing';
      return key ? 'available' : 'locked';
    }
    return 'missing';
  }

  async function getSecret(id) {
    if (memory.has(id)) return memory.get(id);
    if (mode() !== 'encrypted' || !key) return null;
    const rec = await S().get('secrets', id);
    if (!rec) return null;
    try {
      const v = await decrypt(rec);
      memory.set(id, v);
      return v;
    } catch (e) {
      // Never surface secret material in errors.
      throw new Error('Unable to decrypt this secret.');
    }
  }

  async function setSecret(id, value) {
    if (value == null || value === '') { await deleteSecret(id); return; }
    if (mode() === 'encrypted') {
      if (!key) throw new Error('Unlock the credential vault before saving a secret.');
      await S().put('secrets', { id, ...(await encrypt(value)) });
    }
    memory.set(id, value);
  }

  async function deleteSecret(id) {
    memory.delete(id);
    await S().remove('secrets', id);
  }

  async function clearAll() {
    memory.clear();
    key = null;
    vaultMeta = null;
    await S().clear('secrets');
    await S().remove('meta', VAULT_META_ID);
  }

  /** Session-only seeding for dummy sample credentials. */
  function setSessionSecret(id, value) { memory.set(id, value); }

  return {
    loadMeta, mode, isUnlocked, supported, setupVault, unlock, lock, disablePersistence,
    status, getSecret, setSecret, deleteSecret, clearAll, setSessionSecret,
  };
})();
