/** /dev/meaning's texts: queries as typed into search, and description-sized passages */
export const QUERIES = [
  'buy milk',
  'Milch kaufen',
  'call the dentist',
  'Zahnarzt anrufen',
  'tax return',
  'Steuererklärung abgeben',
  'birthday present for mum',
  'Geschenk für Mama',
  'fix the bike brake',
  'Fahrrad reparieren',
  'book flights to Lisbon',
  'renew passport',
  'Wohnung putzen',
  'plan the team offsite',
  'pay the electricity bill',
];

/** About 150 words each: a long description's piece (chunks.ts PIECE_WORDS) */
const twice = (t: string) => `${t} ${t}`;

export const PASSAGES = [
  twice(
    'Before the trip: renew the passport at the town hall, bring two biometric photos, the old passport and the fee. Check the opening hours, the appointment system only takes bookings two weeks ahead. Then book the flights, compare the evening connections, and ask Anna whether she can water the plants while we are away. Pack the adapters, the charger and the travel insurance papers. ',
  ),
  twice(
    'Steuererklärung 2025: Belege für Handwerker, Spenden und Fahrtkosten sammeln, die Lohnsteuerbescheinigung vom Arbeitgeber herunterladen, Elster-Zugang prüfen. Die Nebenkostenabrechnung liegt im Ordner im Arbeitszimmer. Frist ist Ende Juli, mit Steuerberater später. Danach den Bescheid prüfen und Einspruch einlegen, falls die Homeoffice-Pauschale fehlt. ',
  ),
  twice(
    'Team offsite in March: find a venue for twelve people near the lake, with a room for workshops and good train connections. Draft the agenda with two sessions on planning and one on the roadmap, collect dietary needs, and send the invitation by the end of the month. Budget is approved, keep the receipts for accounting. ',
  ),
  twice(
    'Fahrrad: die hintere Bremse schleift, Bremsbeläge wechseln oder in die Werkstatt bringen. Kette ölen, Reifendruck prüfen, Licht vorne flackert, vielleicht das Kabel. Vor dem Urlaub fertig, sonst das Rad von Paul leihen. ',
  ),
  twice(
    'Mum’s birthday on the 14th: order the book she mentioned, a card from all of us, and book a table at the Italian place for Sunday lunch. Ask Tom whether he can pick her up, and remind everyone in the family chat a week before. ',
  ),
];
