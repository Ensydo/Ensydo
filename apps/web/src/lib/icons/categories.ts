import { m } from '#lib/i18n.js';

/** Lucide's categories, in the app's language */
const CATEGORY_LABELS: Record<string, () => string> = {
  accessibility: m.icons_cat_accessibility,
  account: m.icons_cat_account,
  ai: m.icons_cat_ai,
  animals: m.icons_cat_animals,
  arrows: m.icons_cat_arrows,
  buildings: m.icons_cat_buildings,
  charts: m.icons_cat_charts,
  communication: m.icons_cat_communication,
  connectivity: m.icons_cat_connectivity,
  cursors: m.icons_cat_cursors,
  design: m.icons_cat_design,
  development: m.icons_cat_development,
  devices: m.icons_cat_devices,
  education: m.icons_cat_education,
  emoji: m.icons_cat_emoji,
  files: m.icons_cat_files,
  finance: m.icons_cat_finance,
  'food-beverage': m.icons_cat_food_beverage,
  gaming: m.icons_cat_gaming,
  home: m.icons_cat_home,
  layout: m.icons_cat_layout,
  'letters-digits': m.icons_cat_letters_digits,
  logistics: m.icons_cat_logistics,
  mail: m.icons_cat_mail,
  math: m.icons_cat_math,
  medical: m.icons_cat_medical,
  multimedia: m.icons_cat_multimedia,
  nature: m.icons_cat_nature,
  navigation: m.icons_cat_navigation,
  notifications: m.icons_cat_notifications,
  people: m.icons_cat_people,
  photography: m.icons_cat_photography,
  science: m.icons_cat_science,
  security: m.icons_cat_security,
  shapes: m.icons_cat_shapes,
  shopping: m.icons_cat_shopping,
  social: m.icons_cat_social,
  sports: m.icons_cat_sports,
  sustainability: m.icons_cat_sustainability,
  text: m.icons_cat_text,
  time: m.icons_cat_time,
  tools: m.icons_cat_tools,
  transportation: m.icons_cat_transportation,
  travel: m.icons_cat_travel,
  weather: m.icons_cat_weather,
};

/** "food-beverage" -> "Food & drink" (a category a newer Lucide added: from its ID) */
export function categoryLabel(id: string): string {
  const label = CATEGORY_LABELS[id];
  if (label) return label();
  const s = id.replace('-', ' & ').replace(/-/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Everyday topics first in the picker's row, then the rest by name */
const FIRST = [
  'home',
  'food-beverage',
  'shopping',
  'travel',
  'transportation',
  'nature',
  'animals',
  'sports',
  'medical',
  'finance',
  'education',
  'people',
  'gaming',
  'multimedia',
  'photography',
  'time',
  'weather',
  'communication',
  'buildings',
  'tools',
];

/** Lucide's categories in the order the picker offers them */
export const sortCategories = (ids: string[]) => {
  const rank = (id: string) => (FIRST.includes(id) ? FIRST.indexOf(id) : FIRST.length);
  return [...ids].sort(
    (a, b) => rank(a) - rank(b) || categoryLabel(a).localeCompare(categoryLabel(b)),
  );
};
