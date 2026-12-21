/** The JS name of a module's export in ensydo-wasm: `sync/engine.ts` `applyPush` → `sync_engine__applyPush`. */
export const portName = (module: string, name: string) =>
  `${module.replace(/\.ts$/, '').replace(/[/-]/g, '_')}__${name}`;
