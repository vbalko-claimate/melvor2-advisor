import { useState } from "react";
import type { DoneStep, GoalStep } from "../contracts/advice.js";
import { formatMoment } from "./format.js";
import { Mark } from "./Mark.js";

/** Kolik splněných kroků ukázat, než si hráč řekne o další. */
const LIMIT = 6;

/** Co už hráč kvůli cíli udělal, a co měl splněné už na začátku. */
export function DoneSteps({ past, before }: { past: DoneStep[]; before: GoalStep[] }) {
  const [all, setAll] = useState(false);
  if (past.length + before.length === 0) return null;
  return (
    <section>
      <h2>Co už máš hotové</h2>
      {past.length > 0 && (
        <ol className="steps">
          {(all ? past : past.slice(0, LIMIT)).map(({ id, description, doneAt }) => (
            <li key={id}>
              <Mark done />
              <strong>{description}</strong>
              <span className="soft">{formatMoment(doneAt)}</span>
            </li>
          ))}
        </ol>
      )}
      {past.length > LIMIT && !all && (
        <button type="button" className="outline more" onClick={() => setAll(true)}>
          Ukázat všech {past.length} splněných kroků
        </button>
      )}
      {before.length > 0 && (
        <details>
          <summary>Splněné, než se začaly zapisovat časy ({before.length})</summary>
          <ol className="steps">
            {before.map(({ id, description }) => (
              <li key={id}>
                <Mark done />
                <strong>{description}</strong>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
