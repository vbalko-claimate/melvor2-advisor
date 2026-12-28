import { useMemo, useState } from "react";
import type { BankItem } from "../contracts/game-state.js";
import { formatNumber, nameFromId } from "./format.js";
import type { Items } from "./use-character.js";

const GOLD = "MelvorBase:GoldPieces";
const SORTS = { value: "Hodnota", quantity: "Počet", name: "Název" } as const;
type Sort = keyof typeof SORTS;

interface Row {
  id: string;
  name: string;
  quantity: number;
  tab: number;
  /** Null, pokud předmět nejde prodat za GP. */
  value: number | null;
}

interface BankProps {
  bank: BankItem[];
  tabs: string[];
  items: Items | null;
}

export function Bank({ bank, tabs, items }: BankProps) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<number | null>(null);
  const [sort, setSort] = useState<Sort>("value");

  const rows = useMemo(
    () =>
      bank.map(({ id, quantity, tab }): Row => {
        const price = items?.[id]?.sellPrice;
        const value = price?.id === GOLD && price.quantity > 0 ? price.quantity * quantity : null;
        return { id, name: items?.[id]?.name ?? nameFromId(id), quantity, tab, value };
      }),
    [bank, items],
  );
  const search = normalize(query);
  const visible = rows
    .filter((row) => tab === null || row.tab === tab)
    .filter(({ name }) => normalize(name).includes(search))
    .sort((a, b) => compare(a, b, sort));
  const total = rows.reduce((sum, { value }) => sum + (value ?? 0), 0);

  return (
    <>
      <h1>Banka</h1>
      <p>
        {rows.length} druhů předmětů
        {items && <>, prodejem bys získal {formatNumber(total)} GP</>}.
      </p>
      <div className="row controls">
        <label htmlFor="search">
          Hledat
          <input
            id="search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        {tabs.length > 1 && (
          <label htmlFor="tab">
            Záložka
            <select
              id="tab"
              value={tab ?? ""}
              onChange={({ target }) => setTab(target.value === "" ? null : Number(target.value))}
            >
              <option value="">Všechny</option>
              {tabs.map((name, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: index je identita záložky
                <option key={index} value={index}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label htmlFor="sort">
          Řadit podle
          <select id="sort" value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
            {Object.entries(SORTS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {visible.length === 0 ? (
        <p>{query ? `Nic neodpovídá hledání „${query}“.` : "Nejsou tu žádné předměty."}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">Předmět</th>
              <th scope="col" className="number">
                Počet
              </th>
              <th scope="col" className="number">
                Hodnota v GP
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.map(({ id, name, quantity, value }) => (
              <tr key={id}>
                <td>{name}</td>
                <td className="number">{formatNumber(quantity)}</td>
                <td className="number">{value === null ? "–" : formatNumber(value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function compare(a: Row, b: Row, sort: Sort): number {
  const byName = a.name.localeCompare(b.name);
  if (sort === "name") return byName;
  return (b[sort] ?? -1) - (a[sort] ?? -1) || byName;
}

const normalize = (text: string) => text.trim().toLocaleLowerCase("cs");
