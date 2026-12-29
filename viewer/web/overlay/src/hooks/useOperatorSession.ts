/** The public viewer has no operator and no admin session, so it never asks for one. */
export function useOperatorSession(): boolean {
  return false;
}
