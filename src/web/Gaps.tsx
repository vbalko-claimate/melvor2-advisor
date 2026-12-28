import { useState } from "react";
import type { Gap } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import { formatNumber, nameFromId } from "./format.js";

const LIMIT = 6;

/** Levely a předměty, na kterých stojí něco jinde. */
export function Gaps({ gaps, nameOf }: { gaps: Gap[]; nameOf(id: GameId): string }) {
  const [expanded, setExpanded] = useState(false);
  if (gaps.length === 0) return null;
  const needText = ({ need }: Gap): string =>
    need.type === "level"
      ? `${nameFromId(need.skill)} ${need.level}`
      : `${formatNumber(need.quantity)}× ${nameOf(need.item)}`;
  return (
    <section>
      <h2>Co ti kde chybí</h2>
      <p className="soft">Návrhy dávají přednost tomu, co něco z toho doplní.</p>
      <table>
        <thead>
          <tr>
            <th scope="col">Chybí</th>
            <th scope="col">Proč to potřebuješ</th>
          </tr>
        </thead>
        <tbody>
          {(expanded ? gaps : gaps.slice(0, LIMIT)).map((gap) => (
            <tr key={`${needText(gap)} ${gap.reasonText}`}>
              <td>{needText(gap)}</td>
              <td>{gap.reasonText}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!expanded && gaps.length > LIMIT && (
        <button type="button" className="outline more" onClick={() => setExpanded(true)}>
          Ukázat všech {gaps.length}
        </button>
      )}
    </section>
  );
}
