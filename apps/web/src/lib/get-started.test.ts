import { describe, expect, it } from 'vitest';
import {
  BACKUP_NET_MS,
  BACKUP_NET_TASKS,
  backupHeld,
  backupNetDue,
  cardStep,
  checkedCount,
  DEVICES_TASKS,
  devicesDue,
  doneNow,
  shownSteps,
  stepsFor,
  stepStates,
  type BackupCue,
  type DevicesCue,
  type StartEnv,
  type StartFacts,
} from './get-started';

const web: StartEnv = {
  local: false,
  native: false,
  extension: false,
  mobile: null,
  notifications: true,
};
const none: StartFacts = {
  tasks: false,
  dated: false,
  showcase: false,
  devices: [],
  homeScreen: false,
  notifications: false,
  backups: false,
  imported: false,
};

describe('stepsFor', () => {
  it('offers a desktop browser with an account the phone and the extension, no backups', () => {
    expect(stepsFor(web)).toEqual([
      'task',
      'showcase',
      'phone',
      'reminders',
      'date',
      'extension',
      'import',
    ]);
  });

  it('starts local mode in the app with the tour, then backups and import', () => {
    expect(stepsFor({ ...web, local: true, native: true })).toEqual([
      'task',
      'showcase',
      'reminders',
      'date',
      'backup',
      'import',
    ]);
  });

  it('asks the desktop app in local mode for backups too (it makes them by itself)', () => {
    expect(stepsFor({ ...web, local: true, desktop: true })).toContain('backup');
    expect(stepsFor({ ...web, local: false, desktop: true })).not.toContain('backup');
  });

  it('never asks a browser in local mode for backups (it only downloads one when asked)', () => {
    expect(stepsFor({ ...web, local: true })).toEqual([
      'task',
      'showcase',
      'reminders',
      'date',
      'import',
    ]);
  });

  it('offers a phone browser the app but not the extension', () => {
    expect(stepsFor({ ...web, mobile: 'android' })).not.toContain('extension');
    expect(stepsFor({ ...web, mobile: 'ios' })).toContain('phone');
  });

  it('asks the app in local mode for backups, with nothing that needs an account', () => {
    const steps = stepsFor({ ...web, local: true, native: true });
    expect(steps).toContain('backup');
    expect(steps).not.toContain('phone');
    expect(steps).not.toContain('extension');
  });

  it('leaves out the app in the app, and reminders where notifications cannot be had', () => {
    const steps = stepsFor({ ...web, native: true, notifications: false });
    expect(steps).not.toContain('phone');
    expect(steps).not.toContain('extension');
    expect(steps).not.toContain('reminders');
  });
});

describe('doneNow', () => {
  it('ticks the phone off by an Android app among the devices, or the home screen', () => {
    expect(doneNow('phone', none, web)).toBe(false);
    expect(doneNow('phone', { ...none, devices: ['Chrome · Windows', 'Android app'] }, web)).toBe(
      true,
    );
    expect(doneNow('phone', { ...none, homeScreen: true }, { ...web, mobile: 'ios' })).toBe(true);
    expect(doneNow('phone', none, { ...web, native: true })).toBe(true);
  });

  it('ticks the extension off by an extension among the devices, or in the extension', () => {
    expect(doneNow('extension', { ...none, devices: ['Chrome · Windows'] }, web)).toBe(false);
    expect(doneNow('extension', { ...none, devices: ['Firefox extension'] }, web)).toBe(true);
    expect(doneNow('extension', none, { ...web, extension: true })).toBe(true);
  });

  it('ticks the rest off by what they ask for', () => {
    const all: StartFacts = {
      ...none,
      tasks: true,
      showcase: true,
      notifications: true,
      backups: true,
      dated: true,
      imported: true,
    };
    for (const id of ['task', 'date', 'showcase', 'reminders', 'backup', 'import'] as const) {
      expect(doneNow(id, none, web), id).toBe(false);
      expect(doneNow(id, all, web), id).toBe(true);
    }
  });
});

describe('stepStates', () => {
  it('keeps a step done once it was, and a skipped one in the list', () => {
    const states = stepStates(
      ['task', 'showcase', 'phone', 'import'],
      { done: { task: '2026-10-31' }, skipped: { showcase: '2026-10-31' }, hidden: null },
      (id) => id === 'import',
    );
    expect(states).toEqual([
      { id: 'task', state: 'done' },
      { id: 'showcase', state: 'skipped' },
      { id: 'phone', state: 'open' },
      { id: 'import', state: 'done' },
    ]);
  });

  it('calls a skipped step done once it is done after all', () => {
    expect(
      stepStates(['showcase'], { done: {}, skipped: { showcase: 'x' }, hidden: null }, () => true),
    ).toEqual([{ id: 'showcase', state: 'done' }]);
  });
});

describe('checkedCount', () => {
  it('ticks off a skipped step like a done one (sxUbcBqy)', () => {
    expect(
      checkedCount([
        { state: 'done' },
        { state: 'skipped' },
        { state: 'open' },
        { state: 'skipped' },
      ]),
    ).toBe(3);
  });
});

describe('shownSteps', () => {
  it('leaves out what was done by itself before the first task, and counts the rest', () => {
    const started = {
      done: {
        reminders: '2026-11-01T08:00:00Z',
        task: '2026-11-01T09:00:00Z',
        date: '2026-11-01T09:05:00Z',
      },
      skipped: {},
      hidden: null,
    };
    const states = stepStates(['task', 'date', 'reminders', 'import'], started, () => false);
    expect(shownSteps(states, started).map((s) => s.id)).toEqual(['task', 'date', 'import']);
  });

  it('shows everything before the first task (the checklist waits for it anyway)', () => {
    const started = { done: {}, skipped: {}, hidden: null };
    const states = stepStates(['task', 'reminders'], started, (id) => id === 'reminders');
    // Done now but not recorded yet: shown until it's recorded, then left out.
    expect(shownSteps(states, started)).toHaveLength(2);
    const recorded = { ...started, done: { reminders: '2026-11-01T08:00:00Z' } };
    expect(
      shownSteps(
        stepStates(['task', 'reminders'], recorded, () => false),
        recorded,
      ),
    ).toEqual([{ id: 'task', state: 'open' }]);
  });
});

describe('the backup card', () => {
  const cue: BackupCue = { tasks: 4, laterAt: null, since: null, netShown: false };
  const now = Date.parse('2026-11-20T10:00:00Z');

  it('follows the order, backups only once they are next', () => {
    expect(cardStep(['date', 'backup', 'import'], cue, now)).toBe('date');
    expect(cardStep(['backup', 'import'], cue, now)).toBe('backup');
    expect(cardStep([], cue, now)).toBeNull();
    expect(cardStep(['showcase'], null, now)).toBe('showcase');
  });

  it('holds backups back after Later until 3 more tasks', () => {
    const later = { ...cue, laterAt: 4, netShown: true };
    expect(backupHeld(later)).toBe(true);
    expect(cardStep(['backup', 'import'], later, now)).toBe('import');
    expect(cardStep(['backup'], later, now)).toBeNull();
    expect(cardStep(['backup', 'import'], { ...later, tasks: 7 }, now)).toBe('backup');
  });

  it('puts backups first once, after two weeks or 30 tasks', () => {
    expect(backupNetDue({ ...cue, since: now - BACKUP_NET_MS + 1 }, now)).toBe(false);
    expect(backupNetDue({ ...cue, since: now - BACKUP_NET_MS }, now)).toBe(true);
    expect(backupNetDue({ ...cue, tasks: BACKUP_NET_TASKS }, now)).toBe(true);
    expect(cardStep(['date', 'backup'], { ...cue, tasks: BACKUP_NET_TASKS }, now)).toBe('backup');
    // Also over Later, but only once.
    const held = { ...cue, tasks: BACKUP_NET_TASKS, laterAt: BACKUP_NET_TASKS };
    expect(cardStep(['date', 'backup'], held, now)).toBe('backup');
    expect(cardStep(['date', 'backup'], { ...held, netShown: true }, now)).toBe('date');
  });
});

describe('Other devices (gFiOFrVt)', () => {
  const local: StartEnv = { ...web, local: true };

  it('asks local mode after the date and before backups', () => {
    expect(stepsFor(local)).not.toContain('devices');
    expect(stepsFor({ ...local, native: true, sync: true })).toEqual([
      'task',
      'showcase',
      'reminders',
      'date',
      'devices',
      'backup',
      'import',
    ]);
    // An account knows its devices: it never asks.
    expect(stepsFor({ ...web, sync: true })).not.toContain('devices');
  });

  it('shows the extension in a local desktop browser', () => {
    expect(stepsFor(local)).not.toContain('extension');
    expect(stepsFor({ ...local, sync: true })).toContain('extension');
    expect(stepsFor({ ...local, sync: true, mobile: 'android' })).not.toContain('extension');
    expect(stepsFor({ ...local, sync: true, native: true })).not.toContain('extension');
  });

  it('is never ticked off by a fact, only by its answer', () => {
    const all = { ...none, tasks: true, dated: true, backups: true, devices: ['Android app'] };
    expect(doneNow('devices', all, { ...local, sync: true })).toBe(false);
  });

  // Fixed local times, so day changes don't depend on the machine's zone.
  const at = (s: string) => new Date(s).getTime();
  const day1 = at('2026-11-20T09:00:00');
  const cue: DevicesCue = { tasks: 0, since: day1, firstSession: false };

  it('waits for the second day or 10 own tasks, and never comes in the first session', () => {
    expect(devicesDue(cue, at('2026-11-20T23:59:00'))).toBe(false);
    expect(devicesDue(cue, at('2026-11-21T00:01:00'))).toBe(true);
    expect(devicesDue({ ...cue, tasks: DEVICES_TASKS - 1 }, day1)).toBe(false);
    expect(devicesDue({ ...cue, tasks: DEVICES_TASKS }, day1)).toBe(true);
    // The first session: not even with 10 tasks; one kept open over night ends at midnight.
    const first = { ...cue, tasks: DEVICES_TASKS, firstSession: true };
    expect(devicesDue(first, at('2026-11-20T23:00:00'))).toBe(false);
    expect(devicesDue(first, at('2026-11-21T08:00:00'))).toBe(true);
    // A profile from before its start was written down isn't new.
    expect(devicesDue({ ...cue, since: null }, day1)).toBe(true);
  });

  it('is the card once due; until then the next step is, but backups wait for its answer', () => {
    const backup: BackupCue = { tasks: 0, laterAt: null, since: day1, netShown: false };
    const early = at('2026-11-20T12:00:00');
    const later = at('2026-11-21T12:00:00');
    expect(cardStep(['devices', 'reminders'], backup, early, cue)).toBe('reminders');
    expect(cardStep(['devices', 'backup', 'import'], backup, early, cue)).toBe('import');
    // Local mode's extension offers sync too: it waits like the question.
    expect(cardStep(['devices', 'extension'], backup, early, cue)).toBeNull();
    expect(cardStep(['devices', 'extension'], backup, later, cue)).toBe('devices');
    expect(cardStep(['extension'], backup, early, cue)).toBe('extension');
    expect(cardStep(['devices', 'backup'], backup, early, cue)).toBeNull();
    expect(cardStep(['devices', 'backup', 'import'], backup, later, cue)).toBe('devices');
    // Answered ("Just this device"): backups come next.
    expect(cardStep(['backup', 'import'], backup, later, cue)).toBe('backup');
    // The backup safety net still comes first.
    const net = { ...backup, tasks: BACKUP_NET_TASKS };
    expect(cardStep(['devices', 'backup'], net, early, cue)).toBe('backup');
  });
});
