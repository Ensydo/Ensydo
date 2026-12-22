import { beforeAll, describe, expect, it, vi } from 'vitest';

type Listener = (message: unknown, sender: object, respond: (r: unknown) => void) => unknown;

/** The extension's service worker (apps/extension/src/sw.ts): who may ask it for what it keeps. */
describe('messages to the extension', () => {
  let listener: Listener;
  const get = vi.fn(() => Promise.resolve({ token: 'secret' }));

  beforeAll(async () => {
    const event = { addListener: () => {} };
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'ensydo',
        getURL: (path: string) => `chrome-extension://ensydo/${path}`,
        onMessage: { addListener: (l: Listener) => (listener = l) },
        onInstalled: event,
        onStartup: event,
      },
      storage: { local: { get, setAccessLevel: () => Promise.resolve() } },
      alarms: { onAlarm: event, create: () => Promise.resolve() },
      contextMenus: { onClicked: event },
      offscreen: {},
    });
    await import('../../../../extension/src/sw');
  });

  const ask = async (sender: object) => {
    const respond = vi.fn();
    listener({ type: 'storage-get', keys: ['token'] }, sender, respond);
    await Promise.resolve();
    await Promise.resolve();
    return respond.mock.calls;
  };

  it("answers the extension's own pages", async () => {
    const page = { id: 'ensydo', url: 'chrome-extension://ensydo/background.html' };
    expect(await ask(page)).toEqual([[{ token: 'secret' }]]);
  });

  it('answers no script running in a web page', async () => {
    get.mockClear();
    expect(await ask({ id: 'ensydo', url: 'https://example.com/' })).toEqual([]);
    expect(await ask({ id: 'ensydo' })).toEqual([]);
    expect(get).not.toHaveBeenCalled();
  });
});
