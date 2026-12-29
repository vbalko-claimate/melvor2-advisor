import type { Goal, GoalStep } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";
import { goalKey, targetKey } from "../engine/plan-choices.js";
import { nameFromId } from "./format.js";

/** Boj v seznamu toho, co doplněk umí. */
export const COMBAT = "MelvorBase:Combat" as GameId;

/**
 * Co se s krokem děje: běží ve hře, čeká na hráče, čeká jen na jeho výbavu, pustí ho doplněk, je na řadě (bez doplňku),
 * nebo na něj ještě nedošlo.
 */
export type StepState = "running" | "yours" | "setup" | "automatic" | "ready" | "later";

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
      if (isAutomatic(step, skills)) return [step.id, "automatic"];
      const needsSetup = step.combat !== null && step.combat.setup.length > 0;
      return [step.id, needsSetup && skills.includes(COMBAT) ? "setup" : "yours"];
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
    ready.find(({ training }) => training?.skill === active.entity) ??
    // Trénink může běžet ze zásob, i když na celý zbytek ještě nestačí.
    steps.find(({ done, training }) => !done && training?.skill === active.entity)
  );
}

/** K čemu krok je: na co se použije hned, na co potom, a nakonec cíl. Prázdné u cíle. */
export function reasonFor(steps: readonly GoalStep[], { id }: GoalStep): string[] {
  const goal = steps.at(-1);
  const paths: GoalStep[][] = steps.filter((s) => s.dependsOn.includes(id)).map((s) => [s]);
  const seen = new Set<string>();
  // Nejkratší cesta k cíli, delší by jen vyjmenovala celý plán.
  for (const path of paths) {
    const last = path.at(-1);
    if (!last || seen.has(last.id)) continue;
    seen.add(last.id);
    if (last === goal) {
      const chosen = path.length > 3 ? [...path.slice(0, 2), last] : path;
      return chosen.map(({ description }) => description);
    }
    for (const next of steps) if (next.dependsOn.includes(last.id)) paths.push([...path, next]);
  }
  return [];
}

export const isSameGoal = (a: Goal | null, b: Goal | null): boolean =>
  a !== null && b !== null && goalKey(a) === goalKey(b);
/** Stejný cíl, i kdyby si hráč plán mezitím upravil. */
export const isSameTarget = (a: Goal | null, b: Goal | null): boolean =>
  a !== null && b !== null && targetKey(a) === targetKey(b);
