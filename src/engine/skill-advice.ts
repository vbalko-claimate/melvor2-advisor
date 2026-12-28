import type { ActionAdvice, SkillAdvice, SkillMetric } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { actionAdvice } from "./action-advice.js";
import { collectBonuses } from "./bonuses.js";
import { paceModel } from "./pace.js";

const UNREAD_SOURCES = ["oheň z Firemakingu", "dočasné události"];
const UNREAD_BY_SKILL: Record<GameId, string[]> = {
  "MelvorBase:Beastcrafting": ["obětování výrobků (Astral Offerings)"],
  "MelvorBase:Smithing": ["obětování výrobků (Sacrificial Anvil), které dá v průměru o 5 % víc XP"],
};
/** Kratší výroba za hlavní radu nestojí. */
const MIN_SUPPLIES_MS = 10 * 60_000;

/** Vrátí null, pokud appka pro skill nemá model. */
export function skillAdvice(
  state: GameState,
  data: GameData,
  skill: GameId,
  metric: SkillMetric,
): SkillAdvice | null {
  const pool = collectBonuses(state, data, skill);
  const all = [...(data.recipes.get(skill)?.values() ?? [])].flatMap(
    (recipe) => actionAdvice(recipe, state, data, pool) ?? [],
  );
  if (all.length === 0) return null;
  const value = (action: ActionAdvice) => action[metric]?.result ?? 0;
  const byRecipe = (a: ActionAdvice, b: ActionAdvice) => a.recipe.localeCompare(b.recipe);
  const actions = all
    .filter(({ availability }) => availability !== "unmet")
    .sort((a, b) => value(b) - value(a) || byRecipe(a, b));
  return {
    skill,
    metric,
    recommended:
      actions.find((action) => value(action) > 0 && isSustainable(action))?.recipe ?? null,
    actions,
    upcoming: all
      .filter(({ availability }) => availability === "unmet")
      .sort((a, b) => requiredLevel(a) - requiredLevel(b) || byRecipe(a, b)),
    unreadSources: [...UNREAD_SOURCES, ...(UNREAD_BY_SKILL[skill] ?? [])],
  };
}

/** Skilly, pro které appka umí spočítat doporučení. */
export function supportedSkills(data: GameData): GameId[] {
  return [...data.recipes]
    .filter(([, recipes]) => [...recipes.values()].some(paceModel))
    .map(([skill]) => skill);
}

const isSustainable = (action: ActionAdvice): boolean =>
  action.availability === "met" && canSustain(action);

/** Akce by šla dělat delší dobu, kdyby ji hráč měl odemčenou. */
export function canSustain({ consumedTool, supplies }: ActionAdvice): boolean {
  if (consumedTool) return false;
  return !supplies || supplies.lastsForMs >= MIN_SUPPLIES_MS;
}

function requiredLevel({ skill, requirements }: ActionAdvice): number {
  const levels = requirements.map(({ requirement }) =>
    requirement.type === "level" && requirement.skill === skill ? requirement.level : 0,
  );
  return Math.max(0, ...levels);
}
