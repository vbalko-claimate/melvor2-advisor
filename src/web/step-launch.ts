import type { ActionAdvice, Activity, GoalStep, SkillAdvice } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import { recipeId } from "../engine/plan-choices.js";
import { nameFromId } from "./format.js";

/** Skill, ve kterém se krok dělá. Null u boje a u toho, co musí udělat hráč. */
export const skillOf = ({ making, training, combat }: GoalStep): GameId | null =>
  combat ? null : (making?.skill ?? training?.skill ?? null);

/** Čím krok ve hře pustit, nebo proč to teď nejde. */
export function actionFor(
  { making, activities }: GoalStep,
  { skill, recommended, actions }: SkillAdvice,
  avoid: readonly Activity[],
): { action: ActionAdvice; refusal: null } | { action: null; refusal: string } {
  const isUsable = ({ availability, supplies }: ActionAdvice) =>
    availability === "met" && !supplies?.missing.length;
  const isAllowed = ({ recipe }: ActionAdvice) =>
    !avoid.some(({ id }) => id === recipeId(skill, recipe));
  if (!making) {
    const usable = actions.filter((action) => isUsable(action) && isAllowed(action));
    const action =
      // Na tuhle činnost plán chystal suroviny.
      usable.find(({ recipe }) => recipeId(skill, recipe) === activities?.[0]?.id) ??
      usable.find(({ recipe }) => recipe === recommended) ??
      usable[0];
    return action
      ? { action, refusal: null }
      : { action: null, refusal: "Teď tu není nic, co by šlo pustit." };
  }
  const action = actions.find(({ recipe }) => recipe === making.recipe);
  if (action && isUsable(action)) return { action, refusal: null };
  const missing = action?.supplies?.missing.map(({ id }) => nameFromId(id)) ?? [];
  return {
    action: null,
    refusal:
      missing.length > 0
        ? `Pustit teď nejde, chybí ${missing.join(", ")}.`
        : "Pustit teď nejde, postava ještě nesplňuje podmínky.",
  };
}
