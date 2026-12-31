import {
  drafts,
  type Draft,
  type LocalRecord,
  type LookOnly,
  type Rescued,
  type StorageAdapter,
  type SyncEngine,
} from '@ensydo/kernel';
import { oneLine } from './text';

const LOST: Record<string, string> = {
  habit: 'routines',
  habitLog: 'check-ins',
  section: 'sections',
  list: "the list's name and settings",
};

/** What a draft holds, to copy from: the CLI has no Drafts to open later */
function draftLines(d: Draft): string[] {
  const lines = [`  ${d.type === 'comment' ? 'On ' : ''}"${oneLine(d.title)}"`];
  for (const c of d.changes) {
    if (c.what === 'body') lines.push(...c.added.map((l) => `    ${oneLine(l)}`));
    if (c.what === 'comment') lines.push(...c.body.split('\n').map((l) => `    ${oneLine(l)}`));
  }
  return lines;
}

/** What became of changes that couldn't go out, as their list can only be looked at (TZUZD20X) */
export function lookOnlyText(
  { spaceId, kept, lost, back }: LookOnly,
  rescued: Rescued[],
  records: LocalRecord[],
): string {
  const own = records.find((r) => r.id === spaceId)?.payload;
  const name = own?.type === 'list' ? `"${oneLine(own.fields.name)}"` : 'a list';
  const lines = [`You can only look at ${name} now.`];
  const ids = new Set(kept);
  const mine = drafts(rescued, records).filter(
    (d) => ids.has(d.id) || d.with.some((id) => ids.has(id)),
  );
  if (kept.length) {
    const one = kept.length === 1;
    lines.push(
      `${one ? "One change wasn't" : `${kept.length} changes weren't`} sent. ${one ? "It's" : "They're"} kept on this device; copy what you need:`,
      ...mine.flatMap(draftLines),
    );
  }
  const what = [...new Set(Object.values(lost).map((type) => LOST[type] ?? 'other changes'))];
  if (what.length) lines.push(`Not sent and not kept: ${what.join(', ')}.`);
  if (back) lines.push('What you moved or deleted there is back where it was.');
  return lines.join('\n');
}

/** Says it, once: what was said is forgotten, the changes themselves stay on the device. */
export async function sayLookOnly(
  engine: SyncEngine,
  storage: StorageAdapter,
  say: (text: string) => void,
): Promise<void> {
  const told = await engine.lookOnly();
  if (!told.length) return;
  const [rescued, records] = [await engine.rescued(), await storage.all()];
  for (const l of told) say(lookOnlyText(l, rescued, records));
  await engine.forgetLookOnly(told);
}
