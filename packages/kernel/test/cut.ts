import { MemoryStorage } from '@ensydo/kernel';

/** Storage whose writes stop for good after `left` more: the app closed */
export class Cut extends MemoryStorage {
  left = Infinity;
  private write<T>(done: () => Promise<T>): Promise<T> {
    return this.left-- > 0 ? done() : new Promise<T>(() => {});
  }
  override modify(...args: Parameters<MemoryStorage['modify']>) {
    return this.write(() => super.modify(...args));
  }
  override remove(...args: Parameters<MemoryStorage['remove']>) {
    return this.write(() => super.remove(...args));
  }
  override removeUnchanged(...args: Parameters<MemoryStorage['removeUnchanged']>) {
    return this.write(() => super.removeUnchanged(...args));
  }
  override setMeta(...args: Parameters<MemoryStorage['setMeta']>) {
    return this.write(() => super.setMeta(...args));
  }
  override updateMeta(...args: Parameters<MemoryStorage['updateMeta']>) {
    return this.write(() => super.updateMeta(...args));
  }
}

/** Whether the app was closed before `done` was, and can be opened again */
export async function cutOff(storage: Cut, done: Promise<unknown>) {
  const closed = new Promise<true>((resolve) => {
    const look = () => (storage.left < 0 ? resolve(true) : setTimeout(look, 1));
    look();
  });
  const cut = await Promise.race([done.then(() => false), closed]);
  storage.left = Infinity;
  return cut;
}
