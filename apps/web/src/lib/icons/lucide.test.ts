import { describe, expect, it } from 'vitest';
import { BUNDLED_ICONS } from '#lib/list-icons.js';
import { categoryLabel, sortCategories } from './categories';
import { currentName, loadLucide, searchIcons } from './lucide';
import { POPULAR_ICONS } from './popular';
import german from './lucide-keywords.de.json';
import categories from './lucide-categories.json';
import android from '../../../../android/native/app/src/main/assets/lucide.json';

describe('lucide icons', () => {
  it('loads all icons, their tags and categories', async () => {
    const set = await loadLucide();
    expect(Object.keys(set.nodes).length).toBeGreaterThan(1500);
    expect(set.nodes['shopping-cart']).toBeDefined();
    expect(set.categories['animals']).toContain('dog');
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
    for (const name of POPULAR_ICONS) expect(set.nodes[name], name).toBeDefined();
    for (const name of Object.keys(BUNDLED_ICONS))
      expect(set.nodes[currentName(set, name)], name).toBeDefined();
    expect(new Set(POPULAR_ICONS).size).toBe(POPULAR_ICONS.length);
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

  it('labels categories in the app language', () => {
    expect(categoryLabel('food-beverage')).toBe('Food & drink');
    expect(categoryLabel('animals')).toBe('Animals');
    expect(categoryLabel('some-new-thing')).toBe('Some & new thing');
  });

  // The native app's icon picker reads its own copy (`pnpm icons:android`, which reads this source).
  it("the Android app's Popular icons and category order are these", () => {
    expect(android.popular).toEqual(POPULAR_ICONS);
    expect(android.order.en).toEqual(sortCategories(Object.keys(categories)));
  });
});
