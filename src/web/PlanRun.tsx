import { useState } from "react";
import type { Goal, GoalStep } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";
import { readSettings } from "./Automation.js";
import { ActionButton, Busy } from "./Busy.js";
import { formatDuration } from "./format.js";
import { isAutomatic, isSameGoal, isSameTarget, stepStates } from "./plan-state.js";
import type { StepProgress } from "./step-progress.js";
import { type Automation, useAutomation } from "./use-automation.js";
import { readExcludedSkills } from "./use-next-steps.js";

/** Spuštění plánu a co se s ním zrovna děje. Bez doplňku se neukáže. */
export function PlanRun({
  goal,
  steps,
  progress,
  state,
}: {
  goal: Goal;
  /** Jen nehotové kroky. */
  steps: GoalStep[];
  progress: ReadonlyMap<string, StepProgress>;
  state: GameState;
}) {
  const automation = useAutomation();
  const [failure, setFailure] = useState<string | null>(null);
  if (!automation) return null;
  const { run, log } = automation.status;
  const isMine = run !== null && isSameTarget(run.goal, goal);
  const isOutdated = isMine && !isSameGoal(run.goal, goal);
  const stop = async () => setFailure((await automation.stop())?.message ?? null);
  const start = async () => {
    // Doplněk hlídá jen jednu věc, předchozí hlídání se proto nejdřív zastaví.
    const refusal = run && (await automation.stop());
    const result = refusal ?? (await automation.watch(watchRequest(goal, state)));
    setFailure(result?.message ?? null);
  };
  return (
    <div className="plan-run" aria-live="polite">
      {isMine ? (
        <>
          <p>
            <strong>{run.dryRun ? "Plán běží jen nanečisto." : "Plán běží."}</strong>{" "}
            {situation(steps, state, automation, progress)}
          </p>
          {isOutdated && <p>Běží ještě podle plánu před úpravou.</p>}
          {run.launching && (
            <Busy text={`Pouštím ${run.launching}, nech myš i klávesnici v klidu.`} />
          )}
          {log[0] && <p className="soft">{log[0].text}</p>}
        </>
      ) : (
        <p>{offer(steps, state, automation)}</p>
      )}
      <div className="buttons">
        {(!isMine || isOutdated) && (
          <ActionButton
            key="start"
            busyText={run ? "Přepínám plán" : "Spouštím plán"}
            disabled={run?.launching != null}
            onClick={start}
          >
            {isOutdated
              ? "Přejít na upravený plán"
              : run
                ? "Přepnout na tenhle plán"
                : "Spustit plán"}
          </ActionButton>
        )}
        {isMine && (
          <ActionButton key="stop" busyText="Zastavuji plán" onClick={stop}>
            Zastavit plán
          </ActionButton>
        )}
      </div>
      {failure && <p role="alert">{failure}</p>}
    </div>
  );
}

/** Doba a povolené skilly se berou z Automatiky. */
export function watchRequest(goal: Goal, { characterId }: GameState) {
  const { hours, excluded } = readSettings();
  const skills = [...readExcludedSkills(characterId), ...(excluded as GameId[])];
  return {
    hours: Number(hours),
    excludedSkills: [...new Set(skills)],
    dryRun: false,
    goal,
    startNow: true,
  };
}

function offer(steps: GoalStep[], { activeAction }: GameState, { status }: Automation): string {
  if (status.run) {
    return status.run.goal
      ? "Automatika teď jede podle plánu k jinému cíli."
      : "Automatika teď hlídá hru bez plánu.";
  }
  const able = steps.filter((step) => isAutomatic(step, status.skills)).length;
  if (able === 0) {
    return `Všechno, co zbývá, je na tobě. Automatika tě na kroky upozorní a běžící akci nechá doběhnout, potom bude pouštět jiné návrhy. Poběží ${readSettings().hours} h, dobu změníš v Automatice.`;
  }
  const now = activeAction ? `, i místo akce ${activeAction.name}` : "";
  return `Samo se pustí ${able} z ${steps.length} zbývajících kroků. Začne hned${now}. Na ostatní kroky tě upozorní. Poběží ${readSettings().hours} h, dobu změníš v Automatice.`;
}

/** Co ve hře běží a na co plán čeká. */
function situation(
  steps: GoalStep[],
  { activeAction }: GameState,
  { status }: Automation,
  progress: ReadonlyMap<string, StepProgress>,
): string {
  const states = stepStates(steps, activeAction, status.skills);
  const named = (wanted: string) =>
    steps.filter(({ id }) => states.get(id) === wanted).map(({ description }) => description);
  const running = steps.find(({ id }) => states.get(id) === "running");
  const { percent = null, leftMs = null } = (running && progress.get(running.id)) ?? {};
  const yours = named("yours");
  const undressed = named("setup");
  return [
    running &&
      `Právě běží krok ${running.description}${percent === null ? "" : `, hotovo ${percent} %`}${leftMs ? `, zbývá asi ${formatDuration(leftMs)}` : ""}.`,
    !running && activeAction && `Ve hře běží ${activeAction.name}, to do plánu nepatří.`,
    !activeAction && "Ve hře teď nic neběží.",
    yours.length > 0 && `Na tebe čeká: ${yours.join(", ")}.`,
    undressed.length > 0 && `Na tvoji výbavu čeká: ${undressed.join(", ")}.`,
  ]
    .filter(Boolean)
    .join(" ");
}
