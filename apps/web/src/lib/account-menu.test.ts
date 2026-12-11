import { describe, expect, it, vi } from 'vitest';
import { accountMenu, type AccountMenuState } from './account-menu';

const text = new Proxy({}, { get: (_, k) => String(k) }) as never;
const actions = () =>
  new Proxy({} as Record<string, () => void>, {
    get: (o, k: string) => (o[k] ??= vi.fn()),
  }) as never;
const state = (s: Partial<AccountMenuState> = {}): AccountMenuState => ({
  local: false,
  phone: false,
  inAnApp: false,
  admin: false,
  feedbackNew: false,
  steps: null,
  feedbackUnread: false,
  shortcut: 'Ctrl+,',
  ...s,
});
const ids = (s: Partial<AccountMenuState>) => {
  const m = accountMenu(state(s), text, actions());
  return {
    start: m.start?.testid ?? null,
    rows: [m.settings, ...m.main, m.end].map((r) => r.testid),
    help: m.main.find((r) => r.sub)!.sub!.map((r) => r.testid),
  };
};

describe('accountMenu', () => {
  it('has the same rows on desktop and phones, in the same order', () => {
    for (const local of [false, true]) {
      const desktop = ids({ local });
      const phone = ids({ local, phone: true });
      expect(phone.start).toBe(desktop.start);
      expect(phone.rows).toEqual(desktop.rows);
    }
    expect(ids({}).rows).toEqual(['open-settings', 'menu-feedback', 'menu-help-more', 'logout']);
  });

  it('offers Start syncing only without an account, saying it is encrypted', () => {
    expect(ids({}).start).toBeNull();
    const m = accountMenu(state({ local: true }), text, actions());
    expect(m.start).toMatchObject({
      testid: 'menu-start-syncing',
      accent: true,
      hint: 'syncPromise',
    });
  });

  it("shows an account's sync row where the local mode's Start syncing is", () => {
    const a = actions() as unknown as Record<string, ReturnType<typeof vi.fn>>;
    const offer = accountMenu(
      state({ sync: { label: 'Start free trial', hint: '14 days', accent: true, offer: true } }),
      text,
      a as never,
    ).start!;
    expect(offer).toMatchObject({ testid: 'menu-sync', label: 'Start free trial', accent: true });
    offer.run();
    expect(a.offerTrial).toHaveBeenCalledOnce();

    const trial = accountMenu(
      state({
        sync: { label: '12 days left', hint: 'Ends', accent: false, progress: 0.2, offer: false },
      }),
      text,
      a as never,
    ).start!;
    expect(trial).toMatchObject({ testid: 'menu-sync', accent: false, progress: 0.2 });
    trial.run();
    expect(a.openSettings).toHaveBeenCalledWith('plan');
    // Local mode keeps its Start syncing, whatever else is passed.
    const local = accountMenu(
      state({ local: true, sync: { label: 'x', hint: 'y', accent: false, offer: false } }),
      text,
      a as never,
    );
    expect(local.start?.testid).toBe('menu-start-syncing');
  });

  it('shows Get started with its progress while steps are open', () => {
    const m = accountMenu(state({ steps: { progress: '2 of 5' } }), text, actions());
    expect(m.main[0]).toMatchObject({ testid: 'menu-start', trail: '2 of 5' });
  });

  it("keeps Help's rows apart: no shortcuts on phones, no Get the apps inside an app", () => {
    expect(ids({}).help).toEqual([
      'menu-help',
      'open-shortcuts',
      'menu-apps',
      'app-menu-site',
      'app-menu-reload',
    ]);
    expect(ids({ phone: true }).help).not.toContain('open-shortcuts');
    expect(ids({ inAnApp: true }).help).not.toContain('menu-apps');
  });

  it('a reply waiting turns Send feedback into Your feedback, with a dot', () => {
    const m = accountMenu(state({ feedbackUnread: true }), text, actions());
    expect(m.main.find((r) => r.testid === 'menu-feedback')).toMatchObject({
      label: 'feedbackYours',
      dot: true,
    });
  });

  it('Your feedback opens its own page in Settings, next to Help', () => {
    const a = actions() as unknown as Record<string, ReturnType<typeof vi.fn>>;
    accountMenu(state({ feedbackUnread: true }), text, a as never)
      .main.find((r) => r.testid === 'menu-feedback')!
      .run();
    expect(a.openSettings).toHaveBeenCalledWith('yourfeedback');
  });

  it('has an Admin row only for admins, with the dot for new feedback, not on Settings', () => {
    expect(accountMenu(state(), text, actions()).admin).toBeNull();
    const a = actions() as unknown as Record<string, ReturnType<typeof vi.fn>>;
    const m = accountMenu(state({ admin: true, feedbackNew: true }), text, a as never);
    expect(m.admin).toMatchObject({ testid: 'open-admin', dot: true });
    expect(m.settings.dot).toBeUndefined();
    m.admin!.run();
    expect(a.openAdmin).toHaveBeenCalledOnce();
  });
});
