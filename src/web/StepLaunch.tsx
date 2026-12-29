import { useState } from "react";
import type { GoalStep } from "../contracts/advice.js";
import type { LaunchRequest } from "../contracts/automation.js";
import type { GameId } from "../contracts/common.js";
import { ActionButton } from "./Busy.js";
import { LaunchButton } from "./LaunchButton.js";
import type { Editing } from "./PlanChoices.js";
import { watchRequest } from "./PlanRun.js";
import { COMBAT, isSameTarget } from "./plan-state.js";
import { actionFor, skillOf } from "./step-launch.js";
import { type Automation, useAutomation } from "./use-automation.js";
import { useSkillAdvice } from "./use-skill-advice.js";

/** Pustí vybraný krok plánu. Bez doplňku nebo u kroku, který doplněk neumí, se neukáže. */
export function StepLaunch({ step, editing }: { step: GoalStep; editing: Editing }) {
  const automation = useAutomation();
  if (!automation || step.done) return null;
  const { skills } = automation.status;
  const skill = skillOf(step);
  if (skill && skills.includes(skill)) {
    return <SkillLaunch step={step} skill={skill} editing={editing} automation={automation} />;
  }
  if (!step.combat || step.combat.setup.length > 0 || !skills.includes(COMBAT)) return null;
  const { activeAction } = editing.state;
  if (activeAction?.entity === COMBAT && activeAction.name === step.combat.name) return null;
  // Souboj bez hlídání by byl nebezpečný, proto ho pouští jen plán.
  const first = { skill: COMBAT, name: step.combat.name };
  return <PlanLaunch first={first} editing={editing} automation={automation} />;
}

function SkillLaunch({
  step,
  skill,
  editing,
  automation,
}: {
  step: GoalStep;
  skill: GameId;
  editing: Editing;
  automation: Automation;
}) {
  const { goal, state } = editing;
  const { loaded } = useSkillAdvice(state, skill, "xpPerHour");
  if (!loaded) return null;
  const { making, training } = step;
  const { activeAction } = state;
  const found = actionFor(step, loaded.advice, goal.avoid ?? []);
  const isRunning =
    activeAction?.entity === skill &&
    (making ? activeAction.recipe === making.recipe : activeAction.recipe === found.action?.recipe);
  if (!found.action) return isRunning ? null : <p>{found.refusal}</p>;
  const target = {
    ...(making && { product: { id: making.item, quantity: making.quantity } }),
    ...(!making && training && { level: training.level }),
  };
  const { run } = automation.status;
  if (run && isSameTarget(run.goal, goal)) {
    if (isRunning) return null;
    const first = { skill, name: found.action.name, ...target };
    return <PlanLaunch first={first} editing={editing} automation={automation} />;
  }
  return (
    <div className="buttons">
      <LaunchButton action={found.action} {...target} isRunning={isRunning} />
    </div>
  );
}

/** Plán začne tímhle krokem a potom pokračuje dalšími. */
function PlanLaunch({
  first,
  editing: { goal, state },
  automation,
}: {
  first: LaunchRequest;
  editing: Editing;
  automation: Automation;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  const { run } = automation.status;
  const isMine = run !== null && isSameTarget(run.goal, goal);
  const start = async () => {
    const refusal = run && (await automation.stop());
    const result = refusal ?? (await automation.watch({ ...watchRequest(goal, state), first }));
    setFailure(result?.message ?? null);
  };
  return (
    <>
      <div className="buttons">
        <ActionButton busyText="Pouštím" disabled={run?.launching != null} onClick={start}>
          {isMine ? "Přejít na tenhle krok" : "Spustit plán tímhle krokem"}
        </ActionButton>
      </div>
      <p className="soft">Potom bude plán pokračovat dalšími kroky.</p>
      {failure && <p role="alert">{failure}</p>}
    </>
  );
}
