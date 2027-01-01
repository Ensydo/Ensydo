import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./platform', () => ({ isExtension: true }));

const store = new Map<string, string>();
const send = vi.fn();

beforeEach(() => {
  vi.resetModules();
  store.clear();
  send.mockReset();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
  vi.stubGlobal('chrome', { runtime: { sendMessage: send } });
});
afterEach(() => vi.unstubAllGlobals());

async function load(search: string) {
  vi.stubGlobal('location', { search });
  return import('./extension-setup.svelte');
}

describe('the extension setup tab', () => {
  it('asks to close the tab once logged in after a login screen', async () => {
    send.mockResolvedValue({ closed: true });
    const { setupScreen, setupTab } = await load('?setup');
    setupScreen('loading', false);
    setupScreen('login', false);
    setupScreen('ready', true);
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'setup-done' }));
    expect(setupTab.finished).toBe(false);
  });

  it('waits until the device stays unlocked, so the next page asks for no password', async () => {
    send.mockResolvedValue({ closed: true });
    const { setupScreen } = await load('?setup');
    setupScreen('login', false);
    setupScreen('ready', false);
    expect(send).not.toHaveBeenCalled();
    setupScreen('ready', true);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'setup-done' });
  });

  it('says the tab can be closed when it could not be closed', async () => {
    send.mockResolvedValue({ closed: false });
    const { setupScreen, setupTab } = await load('?setup');
    setupScreen('login', false);
    setupScreen('ready', true);
    await vi.waitFor(() => expect(setupTab.finished).toBe(true));
  });

  it('leaves a tab alone that started signed in, or was not opened for setup', async () => {
    const started = await load('?setup');
    started.setupScreen('ready', true);
    expect(send).not.toHaveBeenCalled();

    store.clear(); // another tab: its own sessionStorage and page
    vi.resetModules();
    const other = await load('');
    other.setupScreen('login', false);
    other.setupScreen('ready', true);
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps being the setup tab across a reload, which drops the query', async () => {
    await load('?setup');
    vi.resetModules(); // the reload: a fresh page, same tab's sessionStorage
    const { setupTab } = await load('');
    expect(setupTab.active).toBe(true);
  });
});
