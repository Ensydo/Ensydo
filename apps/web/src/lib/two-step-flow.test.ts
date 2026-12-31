import { ReauthRequiredError } from '@ensydo/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./native/platform', () => ({ apiFetch: vi.fn(), isBundled: false }));

const { TwoStepFlow } = await import('./two-step-flow.svelte');
const { m } = await import('./i18n');

const setup = { secret: 'DEMODEMODEMODEMO', uri: 'otpauth://totp/demo' };
const api = {
  start: vi.fn<() => Promise<typeof setup>>(),
  confirm:
    vi.fn<(code: string) => Promise<{ codes: string[] } | 'wrong_code' | 'too_many_attempts'>>(),
  renew: vi.fn<() => Promise<string[]>>(),
  isOn: vi.fn<() => Promise<boolean>>(),
};
const changed = vi.fn();
let flow: InstanceType<typeof TwoStepFlow>;

beforeEach(() => {
  vi.resetAllMocks();
  api.start.mockResolvedValue(setup);
  api.confirm.mockResolvedValue({ codes: ['demo-aaaa'] });
  api.renew.mockResolvedValue(['demo-bbbb']);
  api.isOn.mockResolvedValue(false);
  flow = new TwoStepFlow(api, changed);
});

const toCode = async () => {
  await flow.start();
  flow.go('code');
  flow.code = '123456';
};

describe('setting up two-factor authentication', () => {
  it('goes from the key over the code to the backup codes', async () => {
    const started = flow.start();
    expect(flow.open).toBe(false);
    await started;
    expect([flow.open, flow.view, flow.step]).toEqual([true, 'scan', 1]);
    flow.go('type');
    expect(flow.step).toBe(1);
    flow.go('code');
    expect(flow.step).toBe(2);
    flow.code = '123456';
    await flow.turnOn();
    expect(api.confirm).toHaveBeenCalledWith('123456');
    expect([flow.view, flow.step, flow.codes]).toEqual(['codes', 3, ['demo-aaaa']]);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('keeps the codes until they are said to be saved', async () => {
    await toCode();
    await flow.turnOn();
    flow.close();
    flow.back();
    expect(flow.open).toBe(true);
    flow.finish();
    expect([flow.open, flow.untold]).toEqual([true, true]);
    flow.kept = true;
    flow.finish();
    expect(flow.open).toBe(false);
  });

  it('stays at the code when it is wrong, tried too often or offline', async () => {
    await toCode();
    api.confirm.mockResolvedValueOnce('wrong_code');
    await flow.turnOn();
    expect([flow.view, flow.code, flow.error]).toEqual(['code', '', m.two_step_wrong_code()]);
    flow.code = '123456';
    api.confirm.mockResolvedValueOnce('too_many_attempts');
    await flow.turnOn();
    expect(flow.error).toBe(m.login_too_many());
    // Offline: the code may still be good.
    flow.code = '123456';
    api.confirm.mockRejectedValueOnce(new Error('offline'));
    await flow.turnOn();
    expect([flow.view, flow.code, flow.error]).toEqual(['code', '123456', m.settings_offline()]);
    expect(changed).not.toHaveBeenCalled();
    // It wasn't on yet: the same code again.
    await flow.turnOn();
    expect([flow.view, flow.codes]).toEqual(['codes', ['demo-aaaa']]);
    expect(api.renew).not.toHaveBeenCalled();
  });

  it('turned on, but the answer was lost: shows new codes instead of calling the code wrong', async () => {
    await toCode();
    api.confirm.mockRejectedValueOnce(new Error('offline'));
    await flow.turnOn();
    api.isOn.mockResolvedValue(true);
    await flow.turnOn();
    expect(api.confirm).toHaveBeenCalledTimes(1);
    expect([flow.view, flow.step, flow.codes, flow.error]).toEqual([
      'codes',
      3,
      ['demo-bbbb'],
      null,
    ]);
  });

  it('closed after a lost answer: the row asks again whether it is on', async () => {
    await toCode();
    api.confirm.mockRejectedValueOnce(new Error('offline'));
    await flow.turnOn();
    flow.close();
    expect(flow.open).toBe(false);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('keeps no key and no codes once it has gone, but does while it is open', async () => {
    await toCode();
    await flow.turnOn();
    flow.forget();
    expect(flow.codes).toEqual(['demo-aaaa']);
    flow.kept = true;
    flow.finish();
    flow.forget();
    expect([flow.setup, flow.codes, flow.code]).toEqual([null, [], '']);
  });

  it('waits for six digits, and for the answer before it closes or goes back', async () => {
    await toCode();
    flow.code = '123';
    await flow.turnOn();
    expect(api.confirm).not.toHaveBeenCalled();
    flow.code = '123456';
    let answer = (_: { codes: string[] }) => {};
    api.confirm.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const done = flow.turnOn();
    flow.close();
    flow.back();
    void flow.turnOn();
    expect([flow.open, flow.view]).toEqual([true, 'code']);
    answer({ codes: ['demo-aaaa'] });
    await done;
    expect(flow.view).toBe('codes');
    expect(api.confirm).toHaveBeenCalledTimes(1);
  });

  it('goes back a step at a time, then closes', async () => {
    await toCode();
    flow.back();
    expect([flow.view, flow.forward, flow.code]).toEqual(['scan', false, '']);
    flow.go('type');
    flow.back();
    expect(flow.view).toBe('scan');
    flow.back();
    expect(flow.open).toBe(false);
  });

  it('says on the row that it could not start', async () => {
    api.start.mockRejectedValueOnce(new Error('offline'));
    await flow.start();
    expect([flow.open, flow.error, flow.busy]).toEqual([false, m.settings_offline(), false]);
  });
});

describe("confirming it's you, in the same dialog", () => {
  it('before the key is shown', async () => {
    api.start.mockRejectedValueOnce(new ReauthRequiredError());
    const done = flow.start();
    await vi.waitFor(() => expect(flow.asking).toBe(true));
    expect([flow.open, flow.view, flow.step]).toEqual([true, 'confirm', null]);
    flow.answer(true);
    await done;
    expect([flow.open, flow.view]).toEqual([true, 'scan']);
  });

  it('refused before the key: closed, and the row says why', async () => {
    api.start.mockRejectedValueOnce(new ReauthRequiredError());
    const done = flow.start();
    await vi.waitFor(() => expect(flow.asking).toBe(true));
    flow.back();
    await done;
    expect([flow.open, flow.error]).toEqual([false, m.reauth_cancelled()]);
  });

  it('between the code and the codes, and back to the code when refused', async () => {
    await toCode();
    api.confirm.mockRejectedValueOnce(new ReauthRequiredError());
    let done = flow.turnOn();
    await vi.waitFor(() => expect(flow.asking).toBe(true));
    flow.back();
    await done;
    expect([flow.open, flow.view, flow.code, flow.error]).toEqual([
      true,
      'code',
      '123456',
      m.reauth_cancelled(),
    ]);
    // The code ran out while the password was typed: back at the code, to type the newest.
    api.confirm.mockRejectedValueOnce(new ReauthRequiredError());
    api.confirm.mockResolvedValueOnce('wrong_code');
    done = flow.turnOn();
    await vi.waitFor(() => expect(flow.asking).toBe(true));
    flow.answer(true);
    await done;
    expect([flow.view, flow.error]).toEqual(['code', m.two_step_wrong_code()]);
  });

  it('closed at the question: nothing is turned on', async () => {
    await toCode();
    api.confirm.mockRejectedValueOnce(new ReauthRequiredError());
    const done = flow.turnOn();
    await vi.waitFor(() => expect(flow.asking).toBe(true));
    flow.close();
    await done;
    expect(flow.open).toBe(false);
    expect(api.confirm).toHaveBeenCalledTimes(1);
  });
});

describe('new backup codes', () => {
  it('shows only them, without steps', async () => {
    await flow.renew();
    expect([flow.open, flow.view, flow.step, flow.codes]).toEqual([
      true,
      'codes',
      null,
      ['demo-bbbb'],
    ]);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('refused who you are: closed', async () => {
    api.renew.mockRejectedValueOnce(new ReauthRequiredError());
    const done = flow.renew();
    await vi.waitFor(() => expect(flow.asking).toBe(true));
    flow.close();
    await done;
    expect([flow.open, flow.error]).toEqual([false, m.reauth_cancelled()]);
    expect(changed).not.toHaveBeenCalled();
  });
});
