import type { Goal, GoalStep } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";
import { nameFromId } from "./format.js";

/** Boj v seznamu toho, co doplněk umí. */
export const COMBAT = "MelvorBase:Combat" as GameId;

/**
 * Co se s krokem děje: běží ve hře, čeká na hráče, pustí ho doplněk, je na řadě (bez doplňku),
 * nebo na něj ještě nedošlo.
 */
export type StepState = "running" | "yours" | "automatic" | "ready" | "later";

/** `skills` jsou skilly, které zvládne místní doplněk. Null, když žádný není. */
export function stepStates(
  steps: readonly GoalStep[],
  activeAction: GameState["activeAction"],
  skills: readonly GameId[] | null,
): Map<string, StepState> {
  const running = runningStep(steps, activeAction);
  return new Map(
    steps.map((step) => {
      if (step === running) return [step.id, "running"];
      if (!step.ready) return [step.id, "later"];
      if (!skills) return [step.id, "ready"];
      return [step.id, isAutomatic(step, skills) ? "automatic" : "yours"];
    }),
  );
}

/** Jestli krok zvládne místní doplněk. */
export function isAutomatic(
  { making, training, combat }: GoalStep,
  skills: readonly GameId[],
): boolean {
  if (combat) return combat.setup.length === 0 && skills.includes(COMBAT);
  const skill = making?.skill ?? training?.skill;
  return skill !== undefined && skills.includes(skill);
}

/** Přesná činnost má přednost před tréninkem, který zvedá každá činnost ve skillu. */
function runningStep(
  steps: readonly GoalStep[],
  active: GameState["activeAction"],
): GoalStep | undefined {
  if (!active) return undefined;
  const ready = steps.filter((step) => step.ready);
  return (
    ready.find(
      ({ making }) => making?.skill === active.entity && making.recipe === active.recipe,
    ) ??
    ready.find(({ fight }) => fight && nameFromId(fight.enemy) === active.name) ??
    ready.find(({ combat }) => active.entity === COMBAT && combat?.name === active.name) ??
    ready.find(({ training }) => training?.skill === active.entity)
  );
}

export const isSameGoal = (a: Goal | null, b: Goal | null): boolean =>
  a !== null && b !== null && keyOf(a) === keyOf(b);
/** Stejný cíl, i kdyby si hráč plán mezitím upravil. */
export const isSameTarget = (a: Goal | null, b: Goal | null): boolean =>
  a !== null && b !== null && targetKey(a) === targetKey(b);
/** Klíč cíle bez úprav plánu. */
export const targetKey = ({ avoid: _, prepare: __, ...target }: Goal): string => keyOf(target);
const keyOf = (goal: Goal) =>
  JSON.stringify(Object.entries(goal).sort(([a], [b]) => (a < b ? -1 : 1)));
