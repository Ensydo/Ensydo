import { registerHooks } from 'node:module';
registerHooks({
  resolve(s, c, next) {
    try { return next(s, c); } catch (e) {
      if (!s.startsWith('.')) throw e;
      for (const x of ['.ts', '/index.ts']) try { return next(s + x, c); } catch {}
      throw e;
    }
  },
});
