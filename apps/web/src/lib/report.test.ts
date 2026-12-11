import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/env', () => ({ version: 'test' }));
vi.mock('./native/platform', () => ({
  DEFAULT_SERVER: '',
  isBundled: false,
  isExtension: false,
  isNative: false,
  serverUrl: () => '',
  token: () => null,
}));

const store = new Map<string, string>();
type Sent = { where: string; level: string; message: string; stack?: string };
const sent: Sent[][] = [];

beforeEach(() => {
  store.clear();
  // Send diagnostics on (lib/telemetry.ts), unless a test says otherwise.
  store.set('ensydo:error-reports', 'true');
  sent.length = 0;
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: string, init: { body: string }) => {
      sent.push((JSON.parse(init.body) as { errors: Sent[] }).errors);
      return Promise.resolve(new Response(null, { status: 204 }));
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('reportError', () => {
  it('sends nothing, nor keeps it, unless Send diagnostics is on', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { reportError, setErrorReports } = await import('./report');
    store.delete('ensydo:error-reports');
    reportError('a', new Error('not wanted'));
    expect(fetch).not.toHaveBeenCalled();
    expect(store.has('ensydo:error-queue')).toBe(false);

    setErrorReports(true);
    reportError('b', new Error('wanted'));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual([expect.objectContaining({ where: 'b', level: 'error' })]);

    // Turned off: what still waits is forgotten.
    store.set('ensydo:error-queue', JSON.stringify([{ where: 'c' }]));
    setErrorReports(false);
    expect(store.has('ensydo:error-queue')).toBe(false);
    expect(store.has('ensydo:error-reports')).toBe(false);
  });
});

describe('flushErrors', () => {
  it('sends what was queued while a send was out right after it (Z8eNLuTu)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let answer = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: { body: string }) => {
        sent.push((JSON.parse(init.body) as { errors: Sent[] }).errors);
        return new Promise<Response>((resolve) => {
          answer = () => resolve(new Response(null, { status: 204 }));
        });
      }),
    );
    const { reportError } = await import('./report');
    reportError('first', new Error('one'));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    // Queued while the first is still being sent.
    reportError('second', new Error('two'));
    answer();
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual([expect.objectContaining({ where: 'second' })]);
    answer();
    await vi.waitFor(() => expect(store.has('ensydo:error-queue')).toBe(false));
  });
});

describe('reportDev', () => {
  it('sends nothing unless Developer is unlocked and Send diagnostics is on', async () => {
    const { reportDev } = await import('./report');
    reportDev('a', 'hidden');
    store.set('ensydo:dev-settings', 'true');
    store.set('ensydo:dev-diagnostics', 'false');
    reportDev('b', 'switched off');
    expect(fetch).not.toHaveBeenCalled();
    expect(store.has('ensydo:error-queue')).toBe(false);

    store.delete('ensydo:dev-diagnostics');
    reportDev('c', 'on by default with Developer');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual([expect.objectContaining({ where: 'dev: c', level: 'info' })]);
  });
});

describe('reportAddLoss', () => {
  it("sends the add flow's state, its steps and a stack, from any device", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { addStep, reportAddLoss } = await import('./add-trail');
    addStep('+ down', { tool: 'tasks', droppable: true });
    addStep('+ let go', { on: 'task', into: true });
    // Strings are names of states: other characters don't get through.
    reportAddLoss('save failed', { title: 12, inline: true, error: 'Buy "milk" & eggs!' });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const [e] = sent[0]!;
    expect(e).toMatchObject({ where: 'add lost: save failed', level: 'warn' });
    expect(e!.message).toContain('title=12 inline=true');
    expect(e!.message).toMatch(
      /steps: -\d+ms \+ down tool=tasks droppable=true \| -\d+ms \+ let go on=task into=true/,
    );
    expect(e!.message).not.toMatch(/"|&|!/);
    expect(e!.stack).toBeTruthy();
  });
});
