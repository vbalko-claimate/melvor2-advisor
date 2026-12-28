import { useEffect, useState } from "react";
import type { RunCheck } from "../contracts/advice.js";
import type { GameState } from "../contracts/game-state.js";
import { get } from "./api.js";
import { formatDuration, formatNumber, nameFromId } from "./format.js";

const LIMIT = 5;
const RECENT_MS = 12 * 3_600_000;

/** Dlouhé běhy a jestli dopadly podle odhadu. `recent` ukáže jen ten dnešní. */
export function Runs({ state, recent = false }: { state: GameState; recent?: boolean }) {
  const { characterId, savedAt } = state;
  const [runs, setRuns] = useState<RunCheck[] | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: nový save může běh prodloužit
  useEffect(() => {
    let active = true;
    get<"GET /api/runs">("/api/runs", { character: characterId }).then((result) => {
      if (active && result.ok) setRuns(result.data);
    });
    return () => {
      active = false;
    };
  }, [characterId, savedAt]);

  if (!runs) return null;
  const isRecent = ({ to }: RunCheck) => Date.parse(savedAt) - Date.parse(to) < RECENT_MS;
  const shown = recent ? runs.filter(isRecent).slice(0, 1) : runs.slice(0, LIMIT);
  if (shown.length === 0) {
    if (recent) return null;
    return (
      <section>
        <h2>Jak to dopadlo</h2>
        <p className="soft">
          Až necháš jednu akci běžet aspoň 2 hodiny, porovnám tu odhad se skutečností. Appka musí
          být zapnutá, když akci spustíš. Potom ji můžeš vypnout.
        </p>
      </section>
    );
  }
  return (
    <section>
      <h2>Jak to dopadlo</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Akce</th>
            <th scope="col">Běžela</th>
            <th scope="col">Získané XP</th>
            <th scope="col">Výsledek</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((run) => (
            <tr key={run.from}>
              <td>
                {run.name}
                <div className="soft">{run.isOpen ? "ještě běží" : formatDay(run.to)}</div>
              </td>
              <td>
                {formatDuration(run.ranMs)}
                {run.idleMs > 0 && <div className="soft">pak {formatDuration(run.idleMs)} nic</div>}
              </td>
              <td>
                {run.progress.map(({ skill, experience, expected }) => (
                  <div key={skill}>
                    {nameFromId(skill)} {formatNumber(experience)}
                    {expected !== null && (
                      <span className="soft"> z čekaných {formatNumber(expected)}</span>
                    )}
                  </div>
                ))}
              </td>
              <td>{run.verdictText}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const formatDay = (date: string): string =>
  new Date(date).toLocaleString("cs", {
    day: "numeric",
    month: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
