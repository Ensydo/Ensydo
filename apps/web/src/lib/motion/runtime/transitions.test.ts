import { describe, expect, it } from 'vitest';
import { MOTION } from '../tokens';
import { CURVES, REST, checkPlan, sample } from './plan';
import { appLeaves, appLeavesNow } from './app-leaves';
import { preset, trackFor } from './transitions';

describe('motion transitions', () => {
  it('a menu below its trigger comes down from it, a little smaller, and lands at rest', () => {
    const t = trackFor('menu', 'in', { preset: preset('pop', { side: 'bottom' }), reduced: false });
    expect(t.from).toMatchObject({ opacity: 0, sx: 0.96, ty: -4 });
    expect(sample(t, t.duration)).toEqual(REST);
    expect(t.duration).toBe(MOTION.pop);
    expect(checkPlan({ tracks: [t] })).toEqual([]);
  });

  it('things leave quicker than they came, on the in curve unless the preset says', () => {
    const p = { preset: preset('pop', { side: 'top' }), reduced: false };
    const out = trackFor('menu', 'out', p);
    expect(out.duration).toBeLessThan(trackFor('menu', 'in', p).duration);
    expect(trackFor('x', 'out', { preset: preset('rise'), reduced: false }).curve).toBe(CURVES.in);
    expect(sample(out, out.duration)).toEqual({ ...REST, opacity: 0 });
  });

  it('a menu or dialog goes as a fade only: it does not shrink or move on its way out', () => {
    for (const side of ['top', 'bottom', 'left', 'right', undefined] as const) {
      const out = trackFor('menu', 'out', { preset: preset('pop', { side }), reduced: false });
      for (const at of [0, out.duration / 2, out.duration])
        expect(sample(out, at)).toMatchObject({ tx: 0, ty: 0, sx: 1, sy: 1 });
    }
  });

  it('as the UI kit had them (tw-animate-css): menus and sheets on ease, a sheet 2.5 rem off with a fade', () => {
    const pop = preset('pop', { side: 'bottom' });
    expect([pop.curve, pop.outCurve]).toEqual([CURVES.ease, CURVES.ease]);
    const sheet = trackFor('sheet', 'in', {
      preset: preset('sheet', { side: 'bottom' }),
      reduced: false,
    });
    // (16 px a rem in a test: no document.)
    expect(sheet.from).toMatchObject({ ty: 40, opacity: 0 });
    expect(sheet.curve).toBe(CURVES.ease);
    const fade = preset('fade');
    expect([fade.curve, fade.outCurve]).toEqual([CURVES.linear, CURVES.linear]);
  });

  it('a sheet given its size comes from its edge by it', () => {
    const t = trackFor('sheet', 'in', {
      preset: preset('sheet', { side: 'bottom', by: 500 }),
      reduced: false,
    });
    expect(t.from.ty).toBe(500);
    expect(t.curve).toBe(CURVES.sheet);
  });

  it('with reduced motion everything only fades', () => {
    for (const name of ['pop', 'sheet', 'rise', 'fade'] as const)
      for (const dir of ['in', 'out'] as const) {
        const t = trackFor('x', dir, {
          preset: preset(name, { side: 'bottom', by: 300 }),
          reduced: true,
        });
        const away = dir === 'in' ? t.from : t.to;
        expect(away, `${name} ${dir}`).toEqual({ ...REST, opacity: 0 });
        expect(t.duration).toBe(MOTION.fade);
      }
  });

  it('the app going: outros asked for in that update take no time, later ones play (AGvzrtMO)', async () => {
    expect(appLeaves()).toBe(false);
    appLeavesNow();
    expect(appLeaves()).toBe(true);
    await Promise.resolve();
    expect(appLeaves()).toBe(false);
  });
});
