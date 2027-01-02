/** When Santa is on the map. Kept apart from his route so the rest of the year loads only this. */
export interface SantaSeason {
  year: number;
  /** When he first shows on the map, still at the workshop. */
  opens: number;
  takeoff: number;
  home: number;
}

/** The season this moment falls in, or null for the rest of the year. */
export function santaSeason(now: number): SantaSeason | null {
  const year = new Date(now).getUTCFullYear();
  const season = {
    year,
    opens: Date.UTC(year, 11, 24, 0),
    takeoff: Date.UTC(year, 11, 24, 9, 45),
    home: Date.UTC(year, 11, 25, 12),
  };
  return now >= season.opens && now < season.home ? season : null;
}
