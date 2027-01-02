export const SAR_CHOICE_STORAGE_KEY = 'shadowbroker_sar_mode_choice';

export function isModeBActive(body: unknown): boolean {
  const products = (body as { products?: { fully_configured?: unknown; enabled?: unknown } } | null)
    ?.products;
  return Boolean(products?.fully_configured ?? products?.enabled);
}

export async function fetchSarModeBActive(
  apiBase: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean | null> {
  try {
    const res = await fetchImpl(`${apiBase}/api/sar/status`, { credentials: 'include' });
    if (!res.ok) return null;
    return isModeBActive(await res.json());
  } catch {
    return null;
  }
}

export function storeSarChoice(choice: 'b_active' | null): void {
  try {
    if (choice) localStorage.setItem(SAR_CHOICE_STORAGE_KEY, choice);
    else localStorage.removeItem(SAR_CHOICE_STORAGE_KEY);
  } catch {
    return;
  }
}
