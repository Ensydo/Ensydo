/** The graph's content (X6hx668Y): lanes of rows of cards; a row is a flow (arrows between) or parallel. */

export type FlowNode = {
  title: string;
  line: string;
  n?: number;
  /** The words of the bubble */
  bubble?: string;
  chips?: string[];
  action?: string;
  actionLabel?: string;
  note?: string;
  side?: boolean;
};

export type Item = {
  node?: FlowNode;
  /** Two outcomes side by side, with a label over them */
  fork?: FlowNode[];
  forkLabel?: string;
  /** The label on the arrow into this item */
  label?: string;
};

export type Row = { items: Item[]; parallel?: boolean; from?: string };

export type Lane = {
  id: string;
  kicker: string;
  title: string;
  intro?: string;
  /** The label on the arrow from the lane above */
  from?: string;
  rows: Row[];
  side?: { label: string; node: FlowNode };
  footnote?: string;
};

const n = (node: FlowNode): Item => ({ node });

export const LANES: Lane[] = [
  {
    id: 'way-in',
    kicker: 'Lane 0',
    title: 'Way in',
    rows: [
      {
        items: [
          {
            fork: [
              {
                title: 'Get started',
                line: 'Uses the app on this device only.',
              },
              {
                title: 'Sync my devices',
                line: 'Sign up, or Log in to an account.',
              },
            ],
            forkLabel: 'Start screen',
          },
          {
            ...n({
              title: 'First open: an empty Inbox',
              line: 'Minute 1 starts here, with the first bubble.',
            }),
            label: 'either way',
          },
        ],
      },
    ],
    footnote:
      'An account that already has tasks (a second device, an invite) skips minute 1 and goes straight to Get started.',
  },
  {
    id: 'minute-1',
    kicker: 'Lane 1',
    title: 'Minute 1 · the guide',
    from: 'Empty Inbox',
    intro:
      'One bubble at a time, "n of 7". Each comes once the screen has settled (what it points at stays put for 0.45 s, 0.7 s after the beat began), and goes as soon as what it points at is pressed. Skip ends the guide for good, on every device, and leaves Get started. Every text names only what the bubble points at.',
    rows: [
      {
        items: [
          n({
            n: 1,
            title: 'Add',
            line: 'Empty Inbox: "Add your first task". "Type it the way you\'d say it, or try one:" Three example chips. The bubble at + (the sidebar\'s Add on desktop) welcomes them: "Welcome! What\'s on your mind? Write it down here." Back there whenever a new task is closed unsaved: "Write down what\'s on your mind here."',
            chips: [
              'Call Anna tomorrow 5pm',
              'Water the plants every Sunday',
              'Buy milk #shopping',
            ],
            note: 'While typing, the line under the examples answers it. No date: "No date, so it stays here in the Inbox. Add one?" with "+ tomorrow", "+ fri 5pm", "+ every day". A date: "It has a date, so it shows in Today on that day." A repeat: "It repeats: once you tick it off, the next one shows." A pause in typing (or an example): the bubble points at Save.',
          }),
          n({
            n: 1,
            title: 'Save',
            line: "On the new task's Save (the phone sheet's round send button), after a short pause in typing (0.6 s), at once after an example or a date word.",
            bubble: 'Tap here to save it.',
            note: 'Desktop: "Click Save, or press Enter."',
          }),
          n({
            n: 2,
            title: 'Open',
            line: 'On their task; the whole row is highlighted, not just its title.',
            bubble: 'Tap your task to open it.',
            note: 'Desktop: "Click your task to open it."',
          }),
          n({
            n: 3,
            title: 'Date',
            line: 'On the date chip, or the calendar button with no date yet: "Set a date here, and a time, repeat or reminder if you like."',
            bubble: 'Change its date, time, repeat or reminder here.',
            action: 'Got it',
            note: 'A press on the button it points at answers it too (its picker opens). Closing the task before this bubble shows keeps the beat; closing it after goes on to Finish.',
          }),
        ],
      },
      {
        from: 'next beat',
        items: [
          n({
            n: 4,
            title: '⋯',
            line: "On the open task's ⋯ button.",
            bubble: 'More is in here: move it to a list, set a deadline or priority, or delete it.',
            action: 'Got it, or open ⋯',
            note: 'Finish waits until the ⋯ menu has opened and closed again.',
          }),
          n({
            n: 5,
            title: 'Finish',
            line: 'On the circle.',
            bubble: 'Done? Tick the circle.',
            action: 'Not yet',
            note: 'A repeating task: "Done? Tick the circle. The next one shows on its day." Ticked off at any beat: on to Routines.',
          }),
          n({
            n: 6,
            title: 'Routines',
            line: 'Phone: first on Browse, after the tick has played (1.4 s): "Your lists, routines and a calendar are all in Browse. Tap it to have a look." They open it; then on its Routines. Desktop: the sidebar\'s Routines.',
            bubble: 'Want to keep up a routine, like reading every day? Try Routines.',
            action: 'Got it, or tap Routines (ends the guide)',
            note: 'It comes about 1.4 s after the tick, beside the Done note (never over its Undo), without waiting for the note to go.',
          }),
          n({
            n: 7,
            title: 'Calendar',
            line: "Browse stays open, on its Calendar. Desktop: the sidebar's Calendar.",
            bubble: 'Or see your tasks on a calendar.',
            action: 'Got it, or tap Calendar',
            note: 'Browse closed by hand: back on Browse with the same words. The end closes Browse.',
          }),
          {
            ...n({
              title: 'Toast',
              line: '"That\'s the basics. Get started has the rest." Stays 10 s. From Routines or Calendar (where Get started isn\'t): "That\'s the basics. Get started, in your Inbox, has the rest." with Open, which goes to the Inbox.',
            }),
            label: 'done',
          },
        ],
      },
    ],
    footnote:
      'Every beat: the bubble stays above the keyboard and hides while the keyboard covers its target. Resizing or rotating re-anchors. Skip shows "Guide skipped. Settings › Help starts it again." with Undo, then goes to Get started. A first task arriving from another device stops the guide here. Every beat dims the screen around its target until the first touch, the first one at + too; the bubble is in the accent colour. A task that isn\'t in the view shown (a date like tomorrow keeps it out of Today) is pointed at where it is: the Inbox in the phone bar or the list in the sidebar, "Your task is in <list>. Tap here to see it."',
  },
  {
    id: 'get-started',
    kicker: 'Lane 2',
    title: 'Get started · the checklist',
    from: 'Skip, or the toast',
    intro:
      'A card atop Inbox and Today, one step at a time. The chevron folds it; Hide is in its list. Ticked steps never come back.',
    rows: [
      {
        items: [
          n({
            n: 1,
            title: 'Add your first task',
            line: 'Done by beat 1.',
          }),
          n({ n: 2, title: 'Take the tour', line: 'Opens the Tour (see below).' }),
          n({
            n: 3,
            title: 'Give a task a date',
            line: 'Often done already by beat 1’s examples.',
          }),
        ],
      },
      {
        from: 'next steps',
        items: [
          n({ n: 4, title: 'Phone app', line: 'Web only.' }),
          n({ n: 5, title: 'Reminders', line: 'Turn them on.' }),
          n({
            n: 6,
            title: 'Other devices',
            line: 'Local mode, from day 2 or 10 tasks.',
          }),
        ],
      },
      {
        from: 'next steps',
        items: [
          n({ n: 7, title: 'Browser extension', line: 'Desktop browsers.' }),
          n({ n: 8, title: 'Backups', line: 'Apps in local mode.' }),
          n({ n: 9, title: 'Import', line: 'Bring tasks from elsewhere.' }),
        ],
      },
    ],
    side: {
      label: 'Side trip',
      node: {
        title: 'The Tour',
        side: true,
        line: 'A sandbox area of sample lists. End the tour trashes it all, with Undo. Also in Settings › Help.',
        chips: [
          'Tour',
          'Dates & repeats',
          'Calendar',
          'Organising',
          'Notes & comments',
          'Board',
          'Quick add & keys',
        ],
      },
    },
  },
  {
    id: 'week-1',
    kicker: 'Lane 3',
    title: 'Week 1 · offers',
    from: 'After minute 1',
    intro:
      'Never in the first session, at most one bubble a day shared with tips, each offer once; No thanks ends it. Settings › Help › The guide › Start again shows them again.',
    rows: [
      {
        parallel: true,
        items: [
          n({
            title: 'Calendar',
            line: 'Trigger: the 3rd task with a time.',
            bubble: 'Tasks with a time are on your Calendar too.',
            action: 'Open Calendar',
            note: 'On the Calendar switch (desktop) or Browse (phone).',
          }),
          n({
            title: 'Routine',
            line: 'Trigger: a task repeating daily, or on 3 or more days a week.',
            bubble: 'Doing this often? As a routine it keeps a streak.',
            action: 'Make it a routine (converts it)',
            note: 'On that task.',
          }),
          n({
            title: 'Board',
            line: 'Trigger: a list’s 2nd section, shown as a list.',
            bubble: 'This list has sections. Show them as board columns?',
            action: 'Show as board',
            note: 'On view options.',
          }),
          n({
            title: 'Lists',
            line: 'Trigger: 10 tasks in the Inbox and no list of your own.',
            bubble: 'A busy Inbox? Lists keep things apart.',
          }),
        ],
      },
    ],
  },
  {
    id: 'any-time',
    kicker: 'Lane 4',
    title: 'Any time',
    from: 'Always there',
    rows: [
      {
        parallel: true,
        items: [
          n({
            title: 'Tips',
            line: 'A bubble once the slow way was used about 3 times.',
            chips: ['Quick-add marks', 'Swipes', 'Drag +', 'Keys'],
          }),
          n({
            title: 'Settings › Help',
            line: 'The Tour, tip cards, The guide › Start again, tips on or off.',
          }),
          n({ title: '⌘K and ?', line: 'Search anything; the shortcuts list.' }),
        ],
      },
    ],
  },
];
