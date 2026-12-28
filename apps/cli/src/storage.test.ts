import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LocalRecord } from '@ensydo/kernel';
import {
  checkChildrenOf,
  checkColdCutoffDay,
  checkColdReads,
  checkQuickAddReads,
  checkRemoveUnchanged,
} from '@ensydo/test-support/storage-cases';
import { describe, expect, it } from 'vitest';
import { SqliteStorage } from './storage';

describe('SqliteStorage', () => {
  it('reads cold records apart, by its indexes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ensydo-cold-'));
    try {
      const storage = SqliteStorage.open(join(dir, 'db.sqlite'));
      await checkColdReads(storage);
      storage.close();
      const again = SqliteStorage.open(join(dir, 'day.sqlite'));
      await checkColdCutoffDay(again);
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('removes only unchanged records', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ensydo-unchanged-'));
    try {
      const storage = SqliteStorage.open(join(dir, 'db.sqlite'));
      await checkRemoveUnchanged(storage);
      storage.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('finds subtasks and comments by their task, by index', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ensydo-children-'));
    try {
      const storage = SqliteStorage.open(join(dir, 'db.sqlite'));
      await checkChildrenOf(storage);
      storage.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('reads only what quick add needs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ensydo-quick-'));
    try {
      const storage = SqliteStorage.open(join(dir, 'db.sqlite'));
      await checkQuickAddReads(storage);
      storage.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('says that the disk is full, and saves again once there is room', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ensydo-full-'));
    try {
      const storage = SqliteStorage.open(join(dir, 'db.sqlite'));
      const { db } = storage as unknown as { db: { exec(sql: string): void } };
      const record = (id: string, body: string): LocalRecord => ({
        id,
        spaceId: 'list',
        keyId: 'key',
        payload: {
          t: '2026-01-01',
          type: 'item',
          schema: 4,
          ts: {},
          fields: { title: '', body, order: 'a0' },
        },
        seq: 1,
        dirty: false,
        rev: 1,
        synced: null,
        pending: null,
      });
      await storage.modify(['old'], () => record('old', 'saved'));
      // The file may not grow: SQLite's own "full", which ends the transaction by itself.
      db.exec('pragma max_page_count = 1');
      const big = 'x'.repeat(100_000);
      await expect(storage.modify(['new'], () => record('new', big))).rejects.toThrow(/full/);
      await expect(storage.updateMeta('note', () => big)).rejects.toThrow(/full/);
      db.exec('pragma max_page_count = 100000');
      expect((await storage.all()).map((r) => r.id)).toEqual(['old']);
      await storage.modify(['new'], () => record('new', big));
      expect((await storage.all()).map((r) => r.id).sort()).toEqual(['new', 'old']);
      storage.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
