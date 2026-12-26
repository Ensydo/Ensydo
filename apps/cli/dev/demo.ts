/**
 * The demo account of the marketing pictures (apps/web/e2e-marketing/demo.ts: a made-up person's
 * week, all of it around its fixed day) for the native app's emulator: signs up a password account on
 * a test server and fills it, as the web's pictures do through Playwright. Its last line of output is
 * the title of a task in the Inbox, which the app shows once it has everything.
 *
 *   ENSYDO_PASSWORD=… node dist/demo.mjs <server> <email> en|de <home>
 *
 * `home` keeps the session and local database, like ~/.config/ensydo.
 */
import {
  createItem,
  createList,
  createSection,
  linkCode,
  orderBetween,
  updateList,
  updateProfile,
  updateSettings,
} from '@ensydo/kernel';
import { demo, NOW, type DemoSeeder } from '../../web/e2e-marketing/demo';
import { LANGS, TEXT } from '../../web/e2e-marketing/text';
import { login, withEngine, type CliEnv } from '../src/session';

const [server, email, langArg, home] = process.argv.slice(2);
const lang = LANGS.find((l) => l === langArg);
const password = process.env.ENSYDO_PASSWORD;
if (!server || !email || !lang || !home || !password) {
  console.error('usage: ENSYDO_PASSWORD=… demo.mjs <server> <email> en|de <home>');
  process.exit(1);
}

// It is the demo's day here, as on the phone (inspect.sh `account demo`): a device refuses changes
// from more than a day ahead of its own clock.
const shift = NOW.getTime() - Date.now();
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...args: [] | [string | number | Date]) {
    super(...((args.length ? args : [RealDate.now() + shift]) as [number]));
  }
  static override now = () => RealDate.now() + shift;
} as DateConstructor;

const env: CliEnv = {
  home,
  fetch,
  out: (l) => console.log(l),
  err: (l) => console.error(l),
  password: () => Promise.resolve(password),
  code: () => Promise.resolve(process.env.ENSYDO_CODE ?? ''),
};

await login(env, 'signup', server, email);
await withEngine(env, async ({ engine, api }) => {
  let listOrder = orderBetween(null, null);
  const last = new Map<string, string>();
  const seeder: DemoSeeder = {
    engine,
    inbox: {
      id: await createList(engine, { name: 'Inbox', order: listOrder, inbox: true }),
      name: 'Inbox',
      path: '/',
      sections: {},
      tasks: {},
    },
    async tasks(list, items) {
      for (const item of items) {
        const { section, ...values } = typeof item === 'string' ? { title: item } : item;
        const order = orderBetween(last.get(list.id) ?? null, null);
        last.set(list.id, order);
        list.tasks[values.title] = await createItem(engine, list.id, {
          ...values,
          order,
          ...(section ? { section: list.sections[section] } : {}),
        });
      }
    },
    set: (list, changes) => updateList(engine, list.id, changes),
    async list(name, { layout, description, sections = [], tasks = [] } = {}) {
      listOrder = orderBetween(listOrder, null);
      const id = await createList(engine, { name, order: listOrder });
      const list = { id, name, path: `/l/${linkCode(id)}`, sections: {}, tasks: {} } as Awaited<
        ReturnType<DemoSeeder['list']>
      >;
      if (layout || description)
        await updateList(engine, id, {
          ...(layout && { layout }),
          ...(description && { description }),
        });
      let order: string | null = null;
      for (const s of sections) {
        order = orderBetween(order, null);
        list.sections[s] = await createSection(engine, id, { name: s, order });
      }
      await this.tasks(list, tasks);
      return list;
    },
  };
  // Without the hero's joke board, as on the listing's Today and lists.
  await demo(seeder, engine.personalSpace, { lang, app: false });
  await updateProfile(engine, await api.profileSpace(), {
    name: TEXT[lang].profile,
    initials: 'EO',
    color: 'slate',
  });
  // Get started and the guide are for new people, not for a picture of someone's week.
  await updateSettings(engine, {
    started: { done: { guide: NOW.toISOString() }, skipped: {}, hidden: NOW.toISOString() },
  });
  await engine.sync();
});
console.log(TEXT[lang].inbox.desk);
