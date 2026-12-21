/**
 * Tasks completed longer ago than this are "cold": the apps don't read them at start, only when
 * something shows them (a list's older completed tasks, Completed, a search, a link). See
 * docs/decisions/the-start-reads-only-what-the-first-screen-needs.md.
 */
export const COLD_DAYS = 7;
