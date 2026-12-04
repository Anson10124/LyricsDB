// Site-wide budgets (calls per minute, all clients together) for the routes
// that ask upstream providers on every cache miss. Each route also keeps its
// own per-IP limit.
export const SHARED_BUDGETS = {
  // Asks every lyrics source at once
  lyricsCandidates: 30,
  platformSearch: 60,
  preview: 60,
  match: 120,
} as const;
