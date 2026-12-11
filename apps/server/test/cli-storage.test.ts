import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkChildrenOf,
  checkColdCutoffDay,
  checkColdReads,
  checkQuickAddReads,
  checkRemoveUnchanged,
} from '@ensydo/core/storage-cases';
import { describe, it } from 'vitest';
import { SqliteStorage } from '../../cli/src/storage';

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
});
