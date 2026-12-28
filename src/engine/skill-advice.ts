import type { ActionAdvice, SkillAdvice, SkillMetric } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { collectBonuses } from "./bonuses.js";
import { gatheringAdvice, isGathering } from "./gathering.js";

const UNREAD_SOURCES = ["vypitý lektvar", "oheň z Firemakingu", "dočasné události"];

/** Vrátí null, pokud appka pro skill nemá model. */
export function skillAdvice(
  state: GameState,
  data: GameData,
  skill: GameId,
  metric: SkillMetric,
): SkillAdvice | null {
  const recipes = [...(data.recipes.get(skill)?.values() ?? [])].filter(isGathering);
  if (recipes.length === 0) return null;
  const pool = collectBonuses(state, data, skill);
  const all = recipes.map((recipe) => gatheringAdvice(recipe, state, data, pool));
  const value = (action: ActionAdvice) => action[metric]?.result ?? 0;
  const byRecipe = (a: ActionAdvice, b: ActionAdvice) => a.recipe.localeCompare(b.recipe);
  return {
    skill,
    metric,
    actions: all
      .filter(({ availability }) => availability !== "unmet")
      .sort((a, b) => value(b) - value(a) || byRecipe(a, b)),
    upcoming: all
      .filter(({ availability }) => availability === "unmet")
      .sort((a, b) => requiredLevel(a) - requiredLevel(b) || byRecipe(a, b)),
    unreadSources: UNREAD_SOURCES,
  };
}

/** Skilly, pro které appka umí spočítat doporučení. */
export function supportedSkills(data: GameData): GameId[] {
  return [...data.recipes]
    .filter(([, recipes]) => [...recipes.values()].some(isGathering))
    .map(([skill]) => skill);
}

function requiredLevel({ skill, requirements }: ActionAdvice): number {
  const levels = requirements.map(({ requirement }) =>
    requirement.type === "level" && requirement.skill === skill ? requirement.level : 0,
  );
  return Math.max(0, ...levels);
}
