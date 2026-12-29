/** Bez diakritiky a velikosti písmen, aby „zelezo“ našlo i „Železo“. */
export const normalize = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

/** Každé hledané slovo musí být v některém z textů. Prázdné hledání najde všechno. */
export function matches(query: string, ...texts: (string | null | undefined)[]): boolean {
  const text = texts.map((entry) => normalize(entry ?? "")).join(" ");
  return normalize(query)
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export interface Searchable {
  name: string;
  /** Oblast, druh a podobně. Hledá se i podle ní. */
  group?: string | null;
}

/** Co odpovídá hledání. Nejdřív názvy, které hledaným textem začínají, jinak zůstává pořadí. */
export function search<T extends Searchable>(options: readonly T[], query: string): T[] {
  const start = normalize(query);
  const found = options.filter(({ name, group }) => matches(query, name, group));
  const isFirst = ({ name }: T) => normalize(name).startsWith(start);
  return [...found.filter(isFirst), ...found.filter((option) => !isFirst(option))];
}
