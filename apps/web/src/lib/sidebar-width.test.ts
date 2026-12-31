import { describe, expect, it } from 'vitest';
import {
  OLD_RAIL,
  SIDEBAR_DEFAULT,
  SIDEBAR_FOLD_PAST,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  draggedWidth,
  fromRailWidth,
  shownWidth,
  sidebarScale,
  sidebarWidth,
} from './sidebar-width';

describe('sidebarWidth', () => {
  it('is the default without a width', () => {
    expect(sidebarWidth(null)).toBe(SIDEBAR_DEFAULT);
    expect(sidebarWidth(undefined)).toBe(SIDEBAR_DEFAULT);
    expect(sidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT);
  });
  it('keeps to the limits', () => {
    expect(sidebarWidth(10)).toBe(SIDEBAR_MIN);
    expect(sidebarWidth(9999)).toBe(SIDEBAR_MAX);
    expect(sidebarWidth(301.4)).toBe(301);
  });
});

describe('sidebarScale', () => {
  it('follows the browser’s text size, not the app’s own', () => {
    for (const rem of [14, 16, 18]) expect(sidebarScale(rem)).toBe(1);
    expect(sidebarScale(24)).toBe(1.5);
    expect(sidebarScale(32)).toBe(2);
    expect(shownWidth(290, sidebarScale(20))).toBe(363);
    expect(shownWidth(301, sidebarScale(18))).toBe(301);
  });
});

describe('draggedWidth', () => {
  it('follows the pointer within the limits', () => {
    expect(draggedWidth(300, 50)).toBe(350);
    expect(draggedWidth(300, 400)).toBe(SIDEBAR_MAX);
    expect(draggedWidth(300, -100)).toBe(SIDEBAR_MIN);
  });
  it('folds only well past the narrowest', () => {
    expect(draggedWidth(300, SIDEBAR_MIN - 300 - SIDEBAR_FOLD_PAST)).toBe(SIDEBAR_MIN);
    expect(draggedWidth(300, SIDEBAR_MIN - 300 - SIDEBAR_FOLD_PAST - 1)).toBe('fold');
  });
});

describe('fromRailWidth', () => {
  it('takes a width saved beside the rail over with the rail added, so the list stays put', () => {
    expect(fromRailWidth('200')).toBe(200 + OLD_RAIL);
    expect(fromRailWidth('333')).toBe(333 + OLD_RAIL);
    expect(fromRailWidth(null)).toBeNull();
    expect(fromRailWidth('null')).toBeNull();
    expect(fromRailWidth('{oops')).toBeNull();
  });
});
