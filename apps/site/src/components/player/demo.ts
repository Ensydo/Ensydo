/**
 * Everything the feature player's replicas show (components/FeaturePlayer.astro, and the full
 * feature sections of the "structure" lab, FeatureSections.astro), in one place: calm, everyday
 * contents. Day numbers in the calendar count from today (the reader's, set by the script).
 */
import { LOCALE, pick, type Lang } from '../../i18n';
import type { Demo } from './render';

export const demoFor = (lang: Lang) =>
  pick<Demo>(lang, {
    en: {
      locale: LOCALE.en,
      // Monday, like the German page and the EU audience (r3: a Sunday start read as US-only)
      weekStart: 1,
      hour12: true,
      user: { name: 'Mara Silva', initials: 'MS' },
      ui: {
        lists: 'Lists',
        routines: 'Routines',
        calendar: 'Calendar',
        newMenu: 'New',
        newTask: 'New task',
        newRoutine: 'New routine',
        inbox: 'Inbox',
        today: 'Today',
        upcoming: 'Upcoming',
        notes: 'Notes',
        tags: 'Tags',
        completed: 'Completed',
        deadlines: 'Deadlines',
        hideAll: 'Hide all',
        relevantToday: 'Relevant today',
        onlyMe: 'Only mine',
        checklist: 'Checklist',
        addItem: 'Add an item',
        done: 'Done',
        details: 'Write down the details',
        save: 'Save',
        comments: 'Comments',
        bar: ['Inbox', 'Today', 'Search', 'Routines', 'Browse'],
        routinesSub: 'All your routines in one view',
        addRoutine: 'Add a routine',
        addCategory: 'Add category',
        routineViews: ['Year', 'Week', 'Month', 'Table'],
        calViews: ['Schedule', 'Day', '4 days', 'Week', 'Month'],
        plan: 'Plan',
      },
      lists: [
        { name: 'Moving to the new flat', icon: 'truck', tint: 'amber' },
        { name: 'Weekend in Lisbon', icon: 'plane', tint: 'sky' },
        { name: 'Home', icon: 'house', tint: 'green' },
        { name: 'Groceries', icon: 'shoppingCart', tint: 'teal' },
      ],
      move: {
        list: 0,
        note: 'Keys on Saturday at 10. The van is booked until 6.',
        sections: [
          {
            name: 'Before the move',
            tasks: [
              {
                title: 'Order internet for the new flat',
                chips: [{ icons: ['calendar'], text: 'Tomorrow' }],
              },
              {
                title: 'Forward the mail',
                chips: [
                  { icons: ['calendar'], text: 'Thursday' },
                  { text: 'paperwork', dot: 'teal' },
                ],
              },
              { title: 'Ask Tom to help carry' },
            ],
          },
          {
            name: 'Packing',
            tasks: [
              {
                title: 'Pack the kitchen',
                chips: [{ icons: ['calendar'], text: 'Friday' }, { progress: [2, 5] }],
              },
              { title: 'Label the boxes by room' },
            ],
          },
          {
            name: 'New place',
            tasks: [{ title: 'Put up the shelves' }, { title: 'Plan a housewarming' }],
          },
        ],
        open: [1, 0],
        detail: {
          note: 'Glasses go in tea towels, not newspaper.',
          todo: ['Spices', 'Cutlery', 'Coffee machine'],
          done: ['Plates and glasses', 'Pots and pans'],
          tick: 1,
        },
      },
      today: {
        habits: [
          { title: 'Stretch', tint: 'green' },
          { title: 'Water the plants', tint: 'blue' },
          { title: 'Read 20 pages', tint: 'amber', done: true },
        ],
        sections: [
          {
            list: 'inbox',
            tasks: [
              {
                title: 'Return the library books',
                chips: [{ icons: ['hourglass'], text: 'Friday' }],
              },
            ],
          },
          {
            list: 0,
            tasks: [
              {
                title: 'Ask the landlord about parking',
                chips: [{ icons: ['calendar', 'bell'], text: '10:00 AM', tone: 'time' }],
              },
            ],
          },
        ],
        typed: 'Call Grandma 6pm',
        when: '6pm',
        chip: 'Today, 6:00 PM',
        task: {
          title: 'Call Grandma',
          chips: [{ icons: ['calendar', 'bell'], text: '6:00 PM', tone: 'time' }],
        },
      },
      board: {
        list: 1,
        columns: [
          {
            name: 'Ideas',
            tasks: [
              { title: 'Tram 28 early in the morning' },
              { title: 'Day trip to Sintra', chips: [{ icons: ['calendar'], text: 'Sunday' }] },
              { title: 'Pastéis de nata in Belém' },
              { title: 'Sunset at a miradouro' },
              { title: 'Lunch at the Time Out Market' },
            ],
          },
          {
            name: 'To book',
            tasks: [
              { title: 'Train to the airport', chips: [{ icons: ['calendar'], text: 'Friday' }] },
              { title: 'Museum tickets' },
              { title: 'Dinner on Saturday', chips: [{ text: 'food', dot: 'amber' }] },
              { title: 'Fado night', chips: [{ icons: ['calendar'], text: 'Saturday' }] },
              { title: 'Day pass for the trams' },
              { title: 'Bikes along the river' },
            ],
          },
          {
            name: 'Booked',
            tasks: [
              { title: 'Flights', chips: [{ icons: ['calendar'], text: 'Fri, 7:40 AM' }] },
              { title: 'Hotel near the river' },
              {
                title: 'Surf lesson in Cascais',
                chips: [{ icons: ['calendar'], text: 'Sat, 10 AM' }],
              },
              {
                title: 'Concert at the Gulbenkian',
                chips: [{ icons: ['calendar'], text: 'Sun, 7 PM' }],
              },
            ],
          },
        ],
        drag: { from: [1, 2], to: 2 },
      },
      cal: {
        items: [
          { day: -1, title: 'Dentist', tint: 'grey', start: 9, end: 10 },
          { day: 0, title: 'Lunch with Sam', tint: 'green', start: 12.5, end: 13.5 },
          { day: 1, title: 'Yoga', tint: 'violet', start: 17, end: 18 },
          { day: 2, title: 'Haircut', tint: 'grey', start: 17, end: 18 },
          { day: 2, title: 'Pack the kitchen', tint: 'amber' },
          { day: 3, title: 'Flights to Lisbon', tint: 'sky' },
          { day: 1, title: 'Forward the mail', tint: 'grey', deadline: true },
        ],
        drag: { day: 0, from: 0, title: 'Call the landlord', tint: 'amber', start: 16, end: 17 },
      },
      habits: {
        items: [
          {
            title: 'Read 20 pages',
            emoji: '📖',
            tint: 'amber',
            streak: 4,
            days: [1, 0, 1, 1, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1],
          },
          {
            title: 'Stretch',
            emoji: '🧘',
            tint: 'green',
            streak: 2,
            days: [0, 1, 0, 0, 1, 1, 0, 1, 0, 0, 1, 1, 1, 0],
          },
          {
            title: 'Drink water',
            emoji: '💧',
            tint: 'blue',
            streak: 5,
            days: [1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1],
          },
          {
            title: 'No phone after 10 pm',
            emoji: '🌙',
            tint: 'violet',
            days: [0, 0, 1, 1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 0],
          },
        ],
        tick: 1,
      },
    },
    de: {
      locale: LOCALE.de,
      weekStart: 1,
      hour12: false,
      user: { name: 'Mara Schmidt', initials: 'MS' },
      ui: {
        lists: 'Listen',
        routines: 'Routinen',
        calendar: 'Kalender',
        newMenu: 'Neu',
        newTask: 'Neue Aufgabe',
        newRoutine: 'Neue Routine',
        inbox: 'Eingang',
        today: 'Heute',
        upcoming: 'Demnächst',
        notes: 'Notizen',
        tags: 'Tags',
        completed: 'Erledigt',
        deadlines: 'Fristen',
        hideAll: 'Alle aus',
        relevantToday: 'Heute relevant',
        onlyMe: 'Nur meine',
        checklist: 'Checkliste',
        addItem: 'Punkt hinzufügen',
        done: 'Erledigt',
        details: 'Details aufschreiben',
        save: 'Speichern',
        comments: 'Kommentare',
        bar: ['Eingang', 'Heute', 'Suche', 'Routinen', 'Übersicht'],
        routinesSub: 'Alle deine Routinen in einer Ansicht',
        addRoutine: 'Routine hinzufügen',
        addCategory: 'Kategorie hinzufügen',
        routineViews: ['Jahr', 'Woche', 'Monat', 'Tabelle'],
        calViews: ['Termine', 'Tag', '4 Tage', 'Woche', 'Monat'],
        plan: 'Planen',
      },
      lists: [
        { name: 'Umzug in die neue Wohnung', icon: 'truck', tint: 'amber' },
        { name: 'Wochenende in Lissabon', icon: 'plane', tint: 'sky' },
        { name: 'Zuhause', icon: 'house', tint: 'green' },
        { name: 'Einkauf', icon: 'shoppingCart', tint: 'teal' },
      ],
      move: {
        list: 0,
        note: 'Schlüssel am Samstag um 10. Der Transporter ist bis 18 Uhr gebucht.',
        sections: [
          {
            name: 'Vor dem Umzug',
            tasks: [
              {
                title: 'Internet für die Wohnung bestellen',
                chips: [{ icons: ['calendar'], text: 'Morgen' }],
              },
              {
                title: 'Nachsendeauftrag stellen',
                chips: [
                  { icons: ['calendar'], text: 'Donnerstag' },
                  { text: 'papierkram', dot: 'teal' },
                ],
              },
              { title: 'Tom fragen, ob er tragen hilft' },
            ],
          },
          {
            name: 'Packen',
            tasks: [
              {
                title: 'Küche einpacken',
                chips: [{ icons: ['calendar'], text: 'Freitag' }, { progress: [2, 5] }],
              },
              { title: 'Kisten nach Zimmer beschriften' },
            ],
          },
          {
            name: 'Neue Wohnung',
            tasks: [{ title: 'Regale aufhängen' }, { title: 'Einweihung planen' }],
          },
        ],
        open: [1, 0],
        detail: {
          note: 'Gläser in Geschirrtücher, nicht in Zeitung.',
          todo: ['Gewürze', 'Besteck', 'Kaffeemaschine'],
          done: ['Teller und Gläser', 'Töpfe und Pfannen'],
          tick: 1,
        },
      },
      today: {
        habits: [
          { title: 'Dehnen', tint: 'green' },
          { title: 'Pflanzen gießen', tint: 'blue' },
          { title: '20 Seiten lesen', tint: 'amber', done: true },
        ],
        sections: [
          {
            list: 'inbox',
            tasks: [
              {
                title: 'Bücher zur Bücherei bringen',
                chips: [{ icons: ['hourglass'], text: 'Freitag' }],
              },
            ],
          },
          {
            list: 0,
            tasks: [
              {
                title: 'Vermieter wegen Parkplatz fragen',
                chips: [{ icons: ['calendar', 'bell'], text: '10:00', tone: 'time' }],
              },
            ],
          },
        ],
        typed: 'Oma anrufen 18 Uhr',
        when: '18 Uhr',
        chip: 'Heute, 18:00',
        task: {
          title: 'Oma anrufen',
          chips: [{ icons: ['calendar', 'bell'], text: '18:00', tone: 'time' }],
        },
      },
      board: {
        list: 1,
        columns: [
          {
            name: 'Ideen',
            tasks: [
              { title: 'Früh mit der Tram 28 fahren' },
              { title: 'Ausflug nach Sintra', chips: [{ icons: ['calendar'], text: 'Sonntag' }] },
              { title: 'Pastéis de nata in Belém' },
              { title: 'Sonnenuntergang am Miradouro' },
              { title: 'Mittagessen im Time Out Market' },
            ],
          },
          {
            name: 'Zu buchen',
            tasks: [
              { title: 'Zug zum Flughafen', chips: [{ icons: ['calendar'], text: 'Freitag' }] },
              { title: 'Museumstickets' },
              { title: 'Abendessen am Samstag', chips: [{ text: 'essen', dot: 'amber' }] },
              { title: 'Fado-Abend', chips: [{ icons: ['calendar'], text: 'Samstag' }] },
              { title: 'Tageskarte für die Tram' },
              { title: 'Mit dem Rad am Fluss entlang' },
            ],
          },
          {
            name: 'Gebucht',
            tasks: [
              { title: 'Flüge', chips: [{ icons: ['calendar'], text: 'Fr., 7:40' }] },
              { title: 'Hotel am Fluss' },
              {
                title: 'Surfstunde in Cascais',
                chips: [{ icons: ['calendar'], text: 'Sa., 10:00' }],
              },
              {
                title: 'Konzert im Gulbenkian',
                chips: [{ icons: ['calendar'], text: 'So., 19:00' }],
              },
            ],
          },
        ],
        drag: { from: [1, 2], to: 2 },
      },
      cal: {
        items: [
          { day: -1, title: 'Zahnarzt', tint: 'grey', start: 9, end: 10 },
          { day: 0, title: 'Mittagessen mit Sam', tint: 'green', start: 12.5, end: 13.5 },
          { day: 1, title: 'Yoga', tint: 'violet', start: 17, end: 18 },
          { day: 2, title: 'Friseur', tint: 'grey', start: 17, end: 18 },
          { day: 2, title: 'Küche einpacken', tint: 'amber' },
          { day: 3, title: 'Flug nach Lissabon', tint: 'sky' },
          { day: 1, title: 'Nachsendeauftrag', tint: 'grey', deadline: true },
        ],
        drag: { day: 0, from: 0, title: 'Vermieter anrufen', tint: 'amber', start: 16, end: 17 },
      },
      habits: {
        items: [
          {
            title: '20 Seiten lesen',
            emoji: '📖',
            tint: 'amber',
            streak: 4,
            days: [1, 0, 1, 1, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1],
          },
          {
            title: 'Dehnen',
            emoji: '🧘',
            tint: 'green',
            streak: 2,
            days: [0, 1, 0, 0, 1, 1, 0, 1, 0, 0, 1, 1, 1, 0],
          },
          {
            title: 'Wasser trinken',
            emoji: '💧',
            tint: 'blue',
            streak: 5,
            days: [1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1],
          },
          {
            title: 'Kein Handy nach 22 Uhr',
            emoji: '🌙',
            tint: 'violet',
            days: [0, 0, 1, 1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 0],
          },
        ],
        tick: 1,
      },
    },
  });
