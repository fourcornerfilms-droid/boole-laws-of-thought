import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sea from 'node:sea';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const IS_SEA = typeof sea?.isSea === 'function' && sea.isSea();

export function getRootDir() {
  if (IS_SEA) return path.dirname(process.execPath);
  if (typeof __dirname !== 'undefined') return path.resolve(__dirname, '..');
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
}

export function getDataDir() {
  if (IS_SEA) {
    const base = process.env.LOCALAPPDATA || process.env.APPDATA || os.homedir();
    const dir = path.join(base, 'BooleStudy');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  return path.join(getRootDir(), 'data');
}

export function loadEnvFiles() {
  const roots = IS_SEA
    ? [
        path.dirname(process.execPath),
        path.resolve(path.dirname(process.execPath), '..'),
        path.resolve(path.dirname(process.execPath), '..', '..'),
        getDataDir(),
      ]
    : [getRootDir(), path.resolve(getRootDir(), '..')];

  for (const dir of roots) {
    const envPath = path.join(dir, '.env');
    if (!fs.existsSync(envPath)) continue;
    try {
      const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const key = line.slice(0, eq).trim();
        let val = line.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (key && !(key in process.env)) {
          process.env[key] = val;
        }
      }
    } catch {
      // Ignore unreadable .env files
    }
  }
}

export function ensureDbPath() {
  if (process.env.DB_PATH) return process.env.DB_PATH;
  if (!IS_SEA) return path.join(getRootDir(), 'data', 'boole.db');

  const target = path.join(getDataDir(), 'boole.db');
  if (!fs.existsSync(target)) {
    const raw = sea.getRawAsset('data/boole.db');
    fs.writeFileSync(target, Buffer.from(raw));
    return target;
  }

  // Auto-upgrade existing user DB if embedded DB has new companion sources, preserving local_progress
  try {
    const check = new DatabaseSync(target);
    const hasComp = check.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='companion_sources'").get();
    const compCount = hasComp ? (check.prepare('SELECT COUNT(*) AS n FROM companion_sources').get()?.n || 0) : 0;
    if (!hasComp || compCount < 3) {
      let savedProgress = [];
      try {
        savedProgress = check.prepare('SELECT device_id, state_json, updated_at FROM local_progress').all();
      } catch {}
      check.close();
      const raw = sea.getRawAsset('data/boole.db');
      fs.writeFileSync(target, Buffer.from(raw));
      if (savedProgress.length) {
        const fresh = new DatabaseSync(target);
        const ins = fresh.prepare('INSERT OR REPLACE INTO local_progress (device_id, state_json, updated_at) VALUES (?, ?, ?)');
        for (const r of savedProgress) ins.run(r.device_id, r.state_json, r.updated_at);
        fresh.close();
      }
    } else {
      check.close();
    }
  } catch {
    // Keep existing DB untouched if check fails
  }
  return target;
}

export function readTextAsset(assetKey) {
  if (IS_SEA) {
    return sea.getAsset(assetKey, 'utf8');
  }
  return fs.readFileSync(path.join(getRootDir(), assetKey), 'utf8');
}

export function readBinaryAsset(assetKey) {
  if (IS_SEA) {
    try {
      const raw = sea.getRawAsset(assetKey);
      return Buffer.from(raw);
    } catch {
      return null;
    }
  }
  const full = path.join(getRootDir(), assetKey);
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) return null;
  return fs.readFileSync(full);
}
