import type { ActionAdvice, SkillAdvice, SkillCoverage, SkillMetric } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { actionAdvice } from "./action-advice.js";
import { collectBonuses } from "./bonuses.js";
import { paceModel } from "./pace.js";
import { passiveSkills } from "./passive.js";

const EVENTS = "dočasné události";
const BONFIRE = "oheň z Firemakingu";
const UNREAD_BY_SKILL: Record<GameId, string[]> = {
  "MelvorBase:Hunting": [
    "růst levelu v deníku zvířete během lovu",
    "delší stopování prvního kusu zvířete, které ještě nemáš objevené",
  ],
  "MelvorBase:Agility": ["zranění při pádu", "zkratky na trati"],
  "MelvorBase:Astrology": ["odměny a bonusy z událostí na obloze"],
  "MelvorBase:Beastcrafting": ["obětování výrobků (Astral Offerings)"],
  "MelvorBase:Smithing": ["obětování výrobků (Sacrificial Anvil), které dá v průměru o 5 % víc XP"],
  "MelvorBase:Thieving": ["zranění při nezdaru a jídlo na doléčení"],
};
/** Kratší výroba za hlavní radu nestojí. */
const MIN_SUPPLIES_MS = 10 * 60_000;

const COMBAT = "S bojem poradí obrazovka Vybavení.";
/** Proč skill nemá model. */
const WITHOUT_MODEL: Record<GameId, string> = {
  "MelvorBase:Attack": COMBAT,
  "MelvorBase:Defence": COMBAT,
  "MelvorBase:Hitpoints": COMBAT,
  "MelvorBase:Magic": COMBAT,
  "MelvorBase:Prayer": "Roste při boji se zapnutou modlitbou. Její XP appka zatím nepočítá.",
  "MelvorBase:Ranged": COMBAT,
  "MelvorBase:Slayer": "Roste za slayer úkoly. Ty se losují, takže čas odhadnout nejde.",
  "MelvorBase:Strength": COMBAT,
};

/** Vrátí null, pokud appka pro skill nemá model. */
export function skillAdvice(
  state: GameState,
  data: GameData,
  skill: GameId,
  metric: SkillMetric,
): SkillAdvice | null {
  const pool = collectBonuses(state, data, skill);
  const recipes = [...(data.recipes.get(skill)?.values() ?? [])];
  const all = recipes.flatMap((recipe) => actionAdvice(recipe, state, data, pool) ?? []);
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
    withoutModel: recipes.filter((recipe) => !paceModel(recipe)).map(({ name }) => name),
    unreadSources: [
      ...(state.bonfireLit === false ? [] : [BONFIRE]),
      EVENTS,
      ...(UNREAD_BY_SKILL[skill] ?? []),
    ],
  };
}

/** Skilly, pro které appka umí spočítat doporučení. */
export function supportedSkills(data: GameData): GameId[] {
  return [...data.recipes]
    .filter(([, recipes]) => [...recipes.values()].some(paceModel))
    .map(([skill]) => skill);
}

/** Každý skill buď má model, nebo důvod, proč ho nemá. */
export function skillCoverage(data: GameData): SkillCoverage {
  const supported = supportedSkills(data);
  const passive = passiveSkills(data);
  const known = new Set([...data.recipes.keys(), ...data.guilds.keys()]);
  return {
    supported,
    passive,
    unsupported: [...known]
      .filter((skill) => !supported.includes(skill) && !passive.includes(skill))
      .map((skill) => ({
        skill,
        reason: unsupportedReason(skill),
        byFighting: WITHOUT_MODEL[skill] === COMBAT,
      })),
  };
}

export const unsupportedReason = (skill: GameId): string =>
  WITHOUT_MODEL[skill] ?? "Pro tenhle skill zatím není výpočet.";

const isSustainable = (action: ActionAdvice): boolean =>
  action.availability === "met" && canSustain(action);

/** Akce by šla spolehlivě dělat delší dobu, kdyby ji hráč měl odemčenou. */
export function canSustain({ consumedTool, risky, supplies }: ActionAdvice): boolean {
  if (consumedTool || risky) return false;
  return !supplies || supplies.lastsForMs >= MIN_SUPPLIES_MS;
}

function requiredLevel({ skill, requirements }: ActionAdvice): number {
  const levels = requirements.map(({ requirement }) =>
    requirement.type === "level" && requirement.skill === skill ? requirement.level : 0,
  );
  return Math.max(0, ...levels);
}
