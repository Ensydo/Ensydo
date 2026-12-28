/**
 * Shows that a change to the web app's code changes nothing on the screen: compares two runs of the
 * screenshot tool, one from before the change and one from after it.
 *
 *   LOOK_CHECK=1 SCREENSHOTS_DIR=/tmp/before TEST_INSTANCE=auto pnpm --filter @ensydo/web screenshots
 *   …the change…
 *   LOOK_CHECK=1 SCREENSHOTS_DIR=/tmp/after TEST_INSTANCE=auto pnpm --filter @ensydo/web screenshots
 *   node apps/web/dev/look-diff.ts /tmp/before /tmp/after [<dir for the diffs>]
 *
 * Exit 1 on one differing pixel, one element whose box or computed style differs, or a screen that
 * is in only one of the runs. No tolerance and no list of exceptions. (What the runs record:
 * e2e-screenshots/look.ts.)
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { chromium, type Page } from '@playwright/test';

export interface Look {
  /** The properties, in the order of a style's values */
  names: string[];
  values: string[];
  /** Per distinct style, the numbers of its values: `0 4 4 7 …` */
  styles: string[];
  /** Tag (or ::before, #text), box (empty: not shown) and style (-1: not shown) */
  elements: [string, string, number][];
}

/** The properties that differ between two styles: `color: red → blue` */
function propsChanged(before: Look, x: number, after: Look, y: number): string[] {
  const read = (look: Look, style: number) => {
    const values = look.styles[style]?.split(' ') ?? [];
    return new Map(look.names.map((name, i) => [name, look.values[Number(values[i])] ?? '–']));
  };
  const [a, b] = [read(before, x), read(after, y)];
  return [...new Set([...a.keys(), ...b.keys()])]
    .filter((name) => a.get(name) !== b.get(name))
    .map((name) => `${name}: ${a.get(name) ?? '–'} → ${b.get(name) ?? '–'}`);
}

/** What differs between two recordings of one screen, a line per element */
export function lookChanged(before: Look, after: Look): string[] {
  if (before.elements.length !== after.elements.length)
    return [`${before.elements.length} elements → ${after.elements.length}`];
  const compared = new Map<string, string[]>();
  return before.elements.flatMap(([tag, box, style], i) => {
    const [tag2, box2, style2] = after.elements[i]!;
    const pair = `${style} ${style2}`;
    if (!compared.has(pair)) compared.set(pair, propsChanged(before, style, after, style2));
    const found = [
      ...(tag === tag2 ? [] : [`${tag} → ${tag2}`]),
      ...(box === box2 ? [] : [`box ${box || 'none'} → ${box2 || 'none'}`]),
      ...compared.get(pair)!,
    ];
    return found.length ? [`#${i} ${tag2}: ${found.join('; ')}`] : [];
  });
}

/** How many pixels differ; a picture that marks them in red (null: none do) */
async function pixels(page: Page, before: Buffer, after: Buffer) {
  if (before.equals(after)) return { count: 0, marked: null };
  return page.evaluate(
    async (pngs) => {
      const [a, b] = await Promise.all(
        pngs.map(async (png) => {
          const blob = await (await fetch(`data:image/png;base64,${png}`)).blob();
          const image = await createImageBitmap(blob);
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext('2d', { willReadFrequently: true })!;
          context.drawImage(image, 0, 0);
          return { canvas, context, data: context.getImageData(0, 0, image.width, image.height) };
        }),
      );
      if (a!.data.width !== b!.data.width || a!.data.height !== b!.data.height)
        return { count: -1, marked: null };
      let count = 0;
      const [x, y] = [a!.data.data, b!.data.data];
      for (let i = 0; i < x.length; i += 4) {
        const same =
          x[i] === y[i] && x[i + 1] === y[i + 1] && x[i + 2] === y[i + 2] && x[i + 3] === y[i + 3];
        if (same) {
          y[i + 3] = 60;
          continue;
        }
        count++;
        y.set([255, 0, 0, 255], i);
      }
      if (!count) return { count, marked: null };
      b!.context.putImageData(b!.data, 0, 0);
      return { count, marked: b!.canvas.toDataURL('image/png').split(',')[1]! };
    },
    [before.toString('base64'), after.toString('base64')],
  );
}

async function main(before: string, after: string, out: string | undefined) {
  const shots = (dir: string) =>
    (readdirSync(dir, { recursive: true }) as string[]).filter(
      (f) => f.endsWith('.png') && !f.startsWith('_failed'),
    );
  const [a, b] = [shots(before), shots(after)];
  if (!a.length || !b.length) throw new Error(`no pictures in ${a.length ? after : before}`);
  const browser = await chromium.launch();
  const page = await browser.newPage();
  let failed = 0;
  for (const file of [...new Set([...a, ...b])].sort()) {
    const found: string[] = [];
    if (!a.includes(file) || !b.includes(file))
      found.push(`only in ${a.includes(file) ? 'before' : 'after'}`);
    else {
      const { count, marked } = await pixels(
        page,
        readFileSync(join(before, file)),
        readFileSync(join(after, file)),
      );
      if (count) found.push(count < 0 ? 'another size' : `${count} pixels`);
      if (marked && out) {
        mkdirSync(dirname(join(out, file)), { recursive: true });
        writeFileSync(join(out, file), Buffer.from(marked, 'base64'));
      }
      const looks = [before, after].map((dir) => join(dir, `${file}.look.gz`));
      if (!looks.every((f) => existsSync(f)))
        throw new Error(`${file}: no recording beside it (run the screenshots with LOOK_CHECK=1)`);
      const [x, y] = looks.map((f) => JSON.parse(gunzipSync(readFileSync(f)).toString()) as Look);
      found.push(...lookChanged(x!, y!));
    }
    if (!found.length) continue;
    failed++;
    console.log(`${file}: ${found.length > 6 ? `${found.length} differences` : ''}`);
    for (const line of found.slice(0, 6)) console.log(`  ${line.slice(0, 600)}`);
  }
  await browser.close();
  console.log(`${a.length} pictures before, ${b.length} after: ${failed} differ`);
  return failed ? 1 : 0;
}

if (process.argv[1]?.endsWith('look-diff.ts')) {
  const [before, after, out] = process.argv.slice(2);
  if (!before || !after) throw new Error('usage: look-diff.ts <before> <after> [<diffs>]');
  process.exit(await main(before, after, out));
}
