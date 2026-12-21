import { describe, it } from 'vitest';
import { MemoryStorage } from '@ensydo/kernel';
import {
  checkChildrenOf,
  checkColdCutoffDay,
  checkColdReads,
  checkQuickAddReads,
  checkRemoveUnchanged,
} from '../../../test-support/src/storage-cases';

describe('MemoryStorage', () => {
  it('reads cold records apart', () => checkColdReads(new MemoryStorage()));
  it('splits the cutoff day by the exact time', () => checkColdCutoffDay(new MemoryStorage()));
  it('removes only unchanged records', () => checkRemoveUnchanged(new MemoryStorage()));
  it('finds subtasks and comments by their task', () => checkChildrenOf(new MemoryStorage()));
  it('reads only what quick add needs', () => checkQuickAddReads(new MemoryStorage()));
});
