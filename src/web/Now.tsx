import { useState } from "react";
import type { Measurement, NextStep } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";
import { actionTitle } from "./action-title.js";
import { Breakdown } from "./Breakdown.js";
import { formatDuration, formatNumber, nameFromId } from "./format.js";
import { sceneFor } from "./scenes.js";
import { useGoal } from "./use-goal.js";
import { useExcludedSkills, useNextSteps } from "./use-next-steps.js";
import { useSkillCoverage } from "./use-skill-advice.js";

const REASONS: Record<NextStep["reason"], string> = {
  goal: "Vede k cíli",
  unlock: "Brzy odemkneš",
  supplies: "Máš suroviny",
  lagging: "Zaostává",
};

/** Úvodní obrazovka: co dělat teď napříč skilly. */
export function Now({ state }: { state: GameState }) {
  const [excluded, setExcluded] = useExcludedSkills(state.characterId);
  const [goal] = useGoal(state.characterId);
  const { loaded, failure } = useNextSteps(state, excluded, goal);
  const { unsupported } = useSkillCoverage();
  const [picked, setPicked] = useState<GameId | null>(null);
  const [opened, setOpened] = useState(false);

  // Hned po vyřazení ještě platí staré návrhy.
  const steps = loaded?.steps.filter(({ action }) => !excluded.includes(action.skill)) ?? [];
  const current = steps.find(({ action }) => action.skill === picked) ?? steps[0];
  const measurementOf = (skill: GameId, recipe: GameId | null) =>
    loaded?.measurements.find((entry) => entry.skill === skill && entry.recipe === recipe) ?? null;

  return (
    <>
      {!loaded && (
        <div aria-busy={!failure}>
          <h1>Co dělat teď</h1>
          {!failure && goal && <p className="soft">Počítám i cestu k tvému cíli.</p>}
          {failure ? <p>{failure.message}</p> : <div className="skeleton" />}
        </div>
      )}
      {loaded && !current && (
        <div className="empty">
          <h1>Teď nemám co navrhnout</h1>
          <p>
            {excluded.length > 0
              ? "U skillů, které nejsou vyřazené, nevidím blízké odemknutí, zásobu surovin ani zaostávání. Některý z vyřazených můžeš vrátit."
              : "U žádného skillu nevidím blízké odemknutí, zásobu surovin ani zaostávání. Nejlepší akce v jednom skillu najdeš v části Skilly."}
          </p>
        </div>
      )}
      {current && (
        <Step
          step={current}
          isRunning={
            state.activeAction?.entity === current.action.skill &&
            state.activeAction.recipe === current.action.recipe
          }
          open={() => setOpened(true)}
          exclude={() => setExcluded([...excluded, current.action.skill])}
        />
      )}
      {steps.length > 1 && (
        <fieldset className="picks">
          <legend className="hidden">Návrhy</legend>
          {steps.map((step) => (
            <button
              key={step.action.skill}
              type="button"
              className="pick"
              aria-pressed={step === current}
              onClick={() => setPicked(step.action.skill)}
            >
              <span>{REASONS[step.reason]}</span>
              <strong>{actionTitle(step.action)}</strong>
              <span>
                {nameFromId(step.action.skill)}, {formatDuration(step.estimatedMs)}
              </span>
            </button>
          ))}
        </fieldset>
      )}
      {loaded && goal && (
        <p className="note">
          Návrhy počítají i s tvým cílem. Všechny kroky k němu najdeš v <a href="#cile">Cílech</a>.
        </p>
      )}
      {loaded && (
        <Running
          state={state}
          measurement={
            state.activeAction &&
            measurementOf(state.activeAction.entity, state.activeAction.recipe)
          }
        />
      )}
      {excluded.length > 0 && (
        <section>
          <h2>Vyřazené skilly</h2>
          <ul className="excluded">
            {excluded.map((skill) => (
              <li key={skill}>
                {nameFromId(skill)}
                <button
                  type="button"
                  className="link"
                  aria-label={`Vrátit ${nameFromId(skill)}`}
                  onClick={() => setExcluded(excluded.filter((id) => id !== skill))}
                >
                  Vrátit
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {unsupported.length > 0 && (
        <p className="soft note">
          Do porovnání zatím nepatří {unsupported.map(({ skill }) => nameFromId(skill)).join(", ")}.
          Důvod najdeš u každého ve Skillech.
        </p>
      )}
      {opened && current && (
        <Breakdown
          action={current.action}
          metric="xpPerHour"
          measurement={measurementOf(current.action.skill, current.action.recipe)}
          close={() => setOpened(false)}
        />
      )}
    </>
  );
}

function Step({
  step,
  isRunning,
  open,
  exclude,
}: {
  step: NextStep;
  isRunning: boolean;
  open(): void;
  exclude(): void;
}) {
  const { action, reasonText, estimatedMs, targetLevel } = step;
  return (
    <div className="hero">
      <div>
        <h1>{actionTitle(action)}</h1>
        <p>
          {isRunning && "Už to děláš. "}
          {reasonText}
        </p>
        <div className="figures">
          <div>
            <b>{formatDuration(estimatedMs)}</b>
            <span>{targetLevel === null ? "vystačí suroviny" : `do levelu ${targetLevel}`}</span>
          </div>
          <div>
            <b>{formatNumber(action.xpPerHour.result)}</b>
            <span>XP za hodinu</span>
          </div>
        </div>
        <div className="buttons">
          <button type="button" className="outline" onClick={open}>
            Jak to vyšlo
          </button>
          <button type="button" className="outline" onClick={exclude}>
            Nenavrhovat {nameFromId(action.skill)}
          </button>
        </div>
      </div>
      <img src={sceneFor(action.skill)} alt="" />
    </div>
  );
}

function Running({
  state: { activeAction },
  measurement,
}: {
  state: GameState;
  measurement: Measurement | null;
}) {
  return (
    <section>
      <h2>Právě běží</h2>
      {!activeAction && <p>Teď nic neběží.</p>}
      {activeAction && (
        <p>
          {activeAction.name} ({nameFromId(activeAction.entity)})
          {measurement
            ? `, naměřeno ${formatNumber(measurement.xpPerHour)} XP za hodinu${comparison(measurement)}.`
            : ". Rychlost zatím není změřená."}
        </p>
      )}
    </section>
  );
}

function comparison({ deviation }: Measurement): string {
  if (deviation === null) return "";
  const percent = Math.round(Math.abs(deviation) * 100);
  if (percent === 0) return ", stejně jako podle výpočtu";
  return `, o ${percent} % ${deviation > 0 ? "víc" : "míň"} než podle výpočtu`;
}
