/** Nové sestavení stránky může výsledky číst jinak, proto platí jen pro to, které je uložilo. */
const BUILD = import.meta.url;
/** Kolik posledních výsledků jednoho druhu držet. */
const LIMIT = 4;

/** Starší výsledek už by mohl radit špatně. */
const MAX_AGE_MS = 3_600_000;

type Entry = [key: string, value: unknown, at: number];

/** Poslední výsledek dlouhého výpočtu, aby stránka po obnovení nezačínala od nuly. */
export function recall<T>(kind: string, key: string): T | null {
  return (
    (read(kind).find(([own, , at]) => own === key && Date.now() - at < MAX_AGE_MS)?.[1] as
      | T
      | undefined) ?? null
  );
}

export function remember(kind: string, key: string, value: unknown): void {
  const entries = [[key, value, Date.now()], ...read(kind).filter(([own]) => own !== key)].slice(
    0,
    LIMIT,
  );
  try {
    localStorage.setItem(`answers:${kind}`, JSON.stringify({ build: BUILD, entries }));
  } catch {
    // Bez úložiště se po obnovení stránky počítá znovu.
  }
}

function read(kind: string): Entry[] {
  try {
    const stored = JSON.parse(localStorage.getItem(`answers:${kind}`) ?? "null");
    return stored?.build === BUILD && Array.isArray(stored.entries) ? stored.entries : [];
  } catch {
    return [];
  }
}
