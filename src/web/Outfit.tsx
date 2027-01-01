import type { FightLoadout } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";
import { formatDuration, nameFromId } from "./format.js";
import { outfitRows } from "./outfit-rows.js";

/** Kompletní výbava na souboj. Co se liší od současného stavu, je zvýrazněné a říká i, co je teď. */
export function Outfit({
  loadout,
  state,
  nameOf,
}: {
  loadout: FightLoadout;
  state: GameState;
  nameOf(id: GameId): string;
}) {
  const rows = outfitRows(loadout, state, nameOf);
  const count = rows.filter(({ differs }) => differs).length;
  return (
    <div className="outfit">
      <p>
        <strong>Výbava, {nameFromId(loadout.style)}.</strong>{" "}
        {count > 0 ? <strong className="warn">{differences(count)}</strong> : "Všechno už tak máš."}
      </p>
      <dl>
        {rows.map(({ key, label, wanted, now, differs }) => (
          <div key={key} className={differs ? "differs" : undefined}>
            <dt>{label}</dt>
            <dd>
              {wanted}
              {differs && <small>Změň, teď: {now}</small>}
            </dd>
          </div>
        ))}
      </dl>
      <p className="soft">
        Modlitby a opasek appka vybírá z toho, co máš.
        {loadout.aidsLastMs !== null &&
          ` Body modliteb a věci v opasku vystačí na ${formatDuration(loadout.aidsLastMs)}.`}
      </p>
    </div>
  );
}

const differences = (count: number): string =>
  count === 1 ? "Liší se 1 věc." : count < 5 ? `Liší se ${count} věci.` : `Liší se ${count} věcí.`;
