import { describe, expect, it } from 'vitest';
import { AREA_ICON, BOARD_ICON, BUNDLED_ICONS, NOTEBOOK_ICON } from '#lib/list-icons.js';
import { GROUP_IDS, GROUP_LABELS, groupOf, ICON_GROUPS, recentIcons } from './groups';
import { currentName, loadLucide, searchIcons } from './lucide';
import german from './lucide-keywords.de.json';
import groups from './icon-groups.json';
import android from '../../../../android/native/app/src/main/assets/lucide.json';

describe('lucide icons', () => {
  it('loads all icons, and their tags', async () => {
    const set = await loadLucide();
    expect(Object.keys(set.nodes).length).toBeGreaterThan(1500);
    expect(set.nodes['shopping-cart']).toBeDefined();
    expect(set.tags['shopping-cart']).toContain('trolley');
  });

  it('finds icons by name first, then by tag', async () => {
    const set = await loadLucide();
    const cart = searchIcons(set, 'cart');
    expect(cart[0]).toMatch(/cart/);
    expect(searchIcons(set, 'money').length).toBeGreaterThan(3);
    expect(searchIcons(set, 'shopping cart')).toContain('shopping-cart');
    expect(searchIcons(set, '  ')).toEqual([]);
    expect(searchIcons(set, 'zzzzqq')).toEqual([]);
  });

  // BFysQHqP: Lucide renamed music to eighth-notes, and the picker drew a blank for it
  it('offers and bundles only icons the set has, under their current names', async () => {
    const set = await loadLucide();
    for (const name of Object.values(ICON_GROUPS).flat()) {
      expect(set.nodes[name], name).toBeDefined();
      expect(currentName(set, name)).toBe(name);
    }
    for (const name of Object.keys(BUNDLED_ICONS))
      expect(set.nodes[currentName(set, name)], name).toBeDefined();
  });

  it('resolves and finds names Lucide renamed', async () => {
    const set = await loadLucide();
    expect(currentName(set, 'music')).toBe('eighth-notes');
    expect(currentName(set, 'dog')).toBe('dog');
    expect(searchIcons(set, 'music')).toContain('eighth-notes');
  });

  it('finds icons by German words too, umlauts or not', async () => {
    const set = await loadLucide();
    expect(searchIcons(set, 'Musik')).toContain('eighth-notes');
    expect(searchIcons(set, 'Einkaufswagen')).toContain('shopping-cart');
    expect(searchIcons(set, 'geldborse')).toContain('wallet');
    // English still works beside it
    expect(searchIcons(set, 'dog')).toContain('dog');
  });

  it('has German words for every icon (after a Lucide update: scripts/lucide-keywords.mjs)', async () => {
    const set = await loadLucide();
    const missing = Object.keys(set.nodes).filter(
      (name) => !(german as Record<string, string>)[name],
    );
    expect(missing).toEqual([]);
  });

  it('offers a few hundred icons in 8 to 10 groups, each in one', () => {
    const all = Object.values(ICON_GROUPS).flat();
    expect(all.length).toBeGreaterThanOrEqual(200);
    expect(all.length).toBeLessThanOrEqual(300);
    expect(all.filter((name, i) => all.indexOf(name) !== i)).toEqual([]);
    expect(GROUP_IDS.length).toBeGreaterThanOrEqual(8);
    expect(GROUP_IDS.length).toBeLessThanOrEqual(10);
    expect(GROUP_IDS.map((id) => GROUP_LABELS[id]())).toContain('Food & drink');
    expect(groupOf('dog')).toBe('nature');
  });

  // What new lists, boards, notebooks and areas start with can be gone back to
  it('has the icons new lists start with in a group', () => {
    for (const icon of ['lucide:list', AREA_ICON, BOARD_ICON, NOTEBOOK_ICON])
      expect(groupOf(icon.slice('lucide:'.length)), icon).toBeDefined();
  });

  it('finds an icon in no group, and keeps a stored one among the recent ones', async () => {
    const set = await loadLucide();
    expect(groupOf('biohazard')).toBeUndefined();
    expect(searchIcons(set, 'biohazard')).toContain('biohazard');
    // Picked when the picker opens, and still there after another is picked
    expect(recentIcons(['heart'], 'biohazard', 'biohazard')).toEqual(['biohazard', 'heart']);
    expect(recentIcons(['heart'], 'biohazard', 'heart')).toEqual(['biohazard', 'heart']);
    // One a search picked, once; one in a group is in its group
    expect(recentIcons(['heart'], null, 'biohazard')).toEqual(['heart', 'biohazard']);
    expect(recentIcons(['heart', 'biohazard'], 'house', 'biohazard')).toEqual([
      'heart',
      'biohazard',
    ]);
    expect(recentIcons([], 'house', 'house')).toEqual([]);
  });

  // The native app's icon picker reads its own copy (`pnpm icons:android`, which reads this source).
  it("the Android app's groups are these, in this order", () => {
    expect(android.groups).toEqual(Object.entries(groups).map(([id, icons]) => ({ id, icons })));
  });
});
