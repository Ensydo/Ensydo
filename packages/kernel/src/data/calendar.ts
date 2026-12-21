/** Guests kept per event, at most: a company-wide invite lists thousands */
export const MAX_ATTENDEES = 100;

export class CalendarParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CalendarParseError';
  }
}
