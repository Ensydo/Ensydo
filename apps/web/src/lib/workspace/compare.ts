/** Newest completion first; tasks without one go last. */
export const byCompletedDesc = (
  a: { completedAt: string | null },
  b: { completedAt: string | null },
) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '');
