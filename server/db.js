import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { ensureDbPath, getRootDir } from './runtime.js';

export const ROOT = getRootDir();
export const DEFAULT_DB_PATH = ensureDbPath();

let _db = null;

export function getDb(dbPath = process.env.DB_PATH || ensureDbPath()) {
  if (_db) return _db;
  _db = new DatabaseSync(dbPath);
  _db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  return _db;
}

export function sha256(str) {
  return crypto.createHash('sha256').update(str).digest('hex');
}
