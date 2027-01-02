/**
 * Whether an aircraft is on the ground (parked, taxiing, landed). Under 40 kt and reported at
 * or under 100 m (or with no speed reported down there), or a fixed-wing aircraft under 40 kt
 * at any reported height: it cannot be flying, so the height is stale or bad, often one left
 * over from before it landed. Helicopters can hover, so only their height counts for them.
 * Anything moving at 40 kt or more is flying or on a take-off or landing run, not landed.
 */
export function isGrounded(
  altM: number | null | undefined,
  speedKt: number | null | undefined,
  heli: boolean,
): boolean {
  const known = typeof speedKt === 'number' && Number.isFinite(speedKt);
  const slow = known && speedKt < 40;
  if (altM != null && Number.isFinite(altM) && altM <= 100) return slow || !known;
  return !heli && slow;
}
