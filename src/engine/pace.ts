import type { Recipe, RecipeKind } from "../contracts/game-data.js";
import type { RecipeBonuses } from "./bonuses.js";

export interface Pace {
  msPerCompletion: number;
  hitsPerCompletion: number;
  /** Šance, že dokončení dá XP a produkt. */
  successChance: number;
}

/** `level` je level skillu, ke kterému akce patří. */
type PaceModel = (recipe: Recipe, bonuses: RecipeBonuses, level: number) => Pace;

/** Posun ve vzorci pro úspěšnost vaření. */
const COOKING_OFFSET = 69;
const THIEVING_OFFSET = 100;
const STUN_MS = 2000;

const MODELS: Partial<Record<RecipeKind, PaceModel>> = {
  woodcutting: woodcuttingPace,
  mining: miningPace,
  fishing: fishingPace,
  artisan: artisanPace,
  cooking: cookingPace,
  thieving: thievingPace,
  firemaking: fixedPace,
  astrology: fixedPace,
  // Doba tratě je součet překážek.
  agility: fixedPace,
};

/** Model rychlosti, nebo undefined pro akce, které appka spočítat neumí. */
export function paceModel({ kind, steps }: Recipe): PaceModel | undefined {
  // Loupež má víc fází a není ověřené, co se stane, když některá nevyjde.
  if (kind === "thieving" && (steps ?? 1) > 1) return undefined;
  return MODELS[kind];
}

/** Každá akce trvá stejně a vždy se povede. */
function fixedPace(recipe: Recipe, bonuses: RecipeBonuses): Pace {
  return paceOf(1, recipe, bonuses);
}

/** Zásah ubere stromu 1 zdraví, s dvojitým poškozením 2. */
function woodcuttingPace(recipe: Recipe, bonuses: RecipeBonuses): Pace {
  const health = Math.max(
    1,
    ((recipe.nodeHealth ?? 1) + bonuses.sum("FlatMaxHealth")) *
      (1 + bonuses.sum("PercentMaxHealth")),
  );
  const double = clamp(bonuses.sum("DoubleDamageChance"));
  const instant = clamp(bonuses.sum("InstantCutChance"));
  return paceOf(expectedHits(Math.ceil(health - 1e-9), double, instant), recipe, bonuses);
}

/**
 * Každý úder má šanci kámen rozbít a zároveň ho o stejný díl naruší.
 * Plně narušený kámen se rozbije vždy, proto je průměr lepší než 1 ÷ šance.
 */
function miningPace(recipe: Recipe, bonuses: RecipeBonuses): Pace {
  const base = recipe.products[0]?.chance ?? 1;
  const chance = clamp(base * (1 + bonuses.sum("PercentIncreaseRockBreakChance")));
  const limit = Math.ceil(1 / chance - 1e-9);
  return paceOf((1 - (1 - chance) ** limit) / chance, recipe, bonuses);
}

/** Úlovek přijde v náhodném čase mezi dolní a horní mezí. */
function fishingPace(recipe: Recipe, bonuses: RecipeBonuses): Pace {
  const shared = 1 + bonuses.sum("PercentInterval");
  const min = recipe.intervalMs.min * (shared + bonuses.sum("PercentMinInterval"));
  const max =
    (recipe.intervalMs.max + bonuses.sum("FlatMaxInterval")) *
    (shared + bonuses.sum("PercentMaxInterval"));
  const msPerCompletion = Math.max(1, (min + Math.max(min, max)) / 2);
  return { hitsPerCompletion: 1, msPerCompletion, successChance: 1 };
}

/** Výrobek vznikne po daném počtu kroků. Krok může další přeskočit. */
function artisanPace(recipe: Recipe, bonuses: RecipeBonuses): Pace {
  const skip = clamp(bonuses.sum("SkipStepChance"));
  return paceOf(expectedHits(recipe.steps ?? 1, skip, 0), recipe, bonuses);
}

/** Pokus trvá vždy stejně, spálené jídlo nedá nic. */
function cookingPace(recipe: Recipe, bonuses: RecipeBonuses, level: number): Pace {
  const proficiency = level + bonuses.sum("FlatProficiency");
  const difficulty = (recipe.difficulty ?? 0) + bonuses.sum("FlatDifficulty");
  const successChance = clamp(
    (COOKING_OFFSET + proficiency) / Math.max(1, COOKING_OFFSET + difficulty),
  );
  return { ...paceOf(1, recipe, bonuses), successChance };
}

/** Nezdar nedá nic a omráčí. */
function thievingPace(recipe: Recipe, bonuses: RecipeBonuses, level: number): Pace {
  const stealth = (level + bonuses.sum("FlatStealth")) * (1 + bonuses.sum("PercentStealth"));
  const perception =
    ((recipe.difficulty ?? 0) + bonuses.sum("FlatPerception")) *
    (1 + bonuses.sum("PercentPerception"));
  const successChance = clamp(
    (THIEVING_OFFSET + stealth) / Math.max(1, THIEVING_OFFSET + perception),
  );
  const stunned = (1 - successChance) * (1 - clamp(bonuses.sum("StunAvoidanceChance")));
  const stunMs = STUN_MS * Math.max(0, 1 + bonuses.sum("PercentStunInterval"));
  const pace = paceOf(1, recipe, bonuses);
  return { ...pace, msPerCompletion: pace.msPerCompletion + stunned * stunMs, successChance };
}

function paceOf(hits: number, recipe: Recipe, bonuses: RecipeBonuses): Pace {
  const flat = recipe.intervalMs.min + bonuses.sum("FlatInterval");
  const interval = Math.max(1, flat * (1 + bonuses.sum("PercentInterval")));
  return { hitsPerCompletion: hits, msPerCompletion: hits * interval, successChance: 1 };
}

/** Průměrný počet zásahů, když `double` ubere dva díly a `instant` všechny. */
function expectedHits(amount: number, double: number, instant: number): number {
  let previous = 0;
  let current = 0;
  for (let left = 1; left <= amount; left++) {
    const next = 1 + (1 - instant) * ((1 - double) * current + double * previous);
    previous = current;
    current = next;
  }
  return current;
}

export const clamp = (chance: number): number => Math.min(1, Math.max(0, chance));
