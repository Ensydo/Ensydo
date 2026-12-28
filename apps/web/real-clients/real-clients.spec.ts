import { expect, test } from '@playwright/test';
import { run } from './run';

/** SEED=5 or SEED=5-9; without, the config makes one up (it's in the test's name) */
const [from = 1, last] = (process.env.SEED ?? '1').split('-').map(Number);
const seeds = last ? last - from + 1 : Number(process.env.SEEDS ?? 1);
const has = (process.env.HAS ?? 'phone,cli,web').split(',') as ('phone' | 'cli' | 'web')[];

for (let seed = from; seed < from + seeds; seed++)
  test(`seed ${seed}: everybody ends up with the same, and nothing is lost`, async ({
    browser,
  }, info) => {
    const work = Number(process.env.WORK ?? 40) * 1000;
    const { problems, log } = await run({ seed, work, dir: info.outputPath('run'), browser, has });
    await info.attach('log', { body: log.join('\n') });
    expect(problems.join('\n\n').slice(0, 20_000)).toBe('');
  });
