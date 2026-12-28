import type { ActionAdvice, Explanation } from "../contracts/advice.js";
import type { Confidence, GameId } from "../contracts/common.js";
import type { GameData, Recipe } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { type BonusPool, RecipeBonuses } from "./bonuses.js";
import { checkRequirements, combineStatuses } from "./requirements.js";

const HOUR_MS = 3_600_000;
const GOLD: GameId = "MelvorBase:GoldPieces";

/** Bonusy, které mění jen kořist, ne XP. */
const LOOT_STATS = new Set([
  "AdditionalProductQuantityChance",
  "BarItemChance",
  "DoublingChance",
  "EssenceItemChance",
  "FlatFishChance",
  "FlatOnCutItemChance",
  "FlatOnCutItemQuantity",
  "FlatOnHitItemChance",
  "FlatOnHitItemQuantity",
  "FlatProductQuantity",
  "IncreasedSpecialProductChance",
  "JunkRerollChance",
  "JunkToGP",
  "PercentOnHitItemChance",
  "PreservationChance",
  "SecondSpecialItemChance",
  "StoneItemChance",
]);

/** Staty, se kterými vzorec sedí na historii savů. Jiný započtený stat dělá z výsledku odhad. */
const PROVEN_STATS = new Set([
  "DoubleDamageChance",
  "FlatMaxInterval",
  "PercentIncreaseRockBreakChance",
  "PercentXPGained",
]);

interface Pace {
  msPerCompletion: number;
  hitsPerCompletion: number;
}

type GatheringKind = "woodcutting" | "mining" | "fishing";

const PACE: Record<GatheringKind, (recipe: Recipe, bonuses: RecipeBonuses) => Pace> = {
  woodcutting: woodcuttingPace,
  mining: miningPace,
  fishing: fishingPace,
};

export function isGathering(recipe: Recipe): recipe is Recipe & { kind: GatheringKind } {
  return recipe.kind in PACE;
}

/** Spočítá rychlost jedné akce sběrných skillů. */
export function gatheringAdvice(
  recipe: Recipe & { kind: GatheringKind },
  state: GameState,
  data: GameData,
  pool: BonusPool,
): ActionAdvice {
  const bonuses = new RecipeBonuses(pool, recipe);
  const pace = PACE[recipe.kind](recipe, bonuses);
  const paceBonuses = [...bonuses.applied];
  const completionsPerHour = HOUR_MS / pace.msPerCompletion;
  const xpPerCompletion = recipe.baseExperience * (1 + bonuses.sum("PercentXPGained"));
  bonuses.reportUnused(LOOT_STATS);

  const requirements = checkRequirements(recipe.requirements, state, data);
  return {
    skill: recipe.skill,
    recipe: recipe.id,
    name: recipe.name,
    msPerCompletion: pace.msPerCompletion,
    xpPerCompletion,
    availability: combineStatuses(requirements.map(({ status }) => status)),
    requirements,
    xpPerHour: {
      formulaId: `${recipe.kind}-xp`,
      confidence: confidenceOf(bonuses),
      base: recipe.baseExperience,
      applied: bonuses.applied,
      notApplied: bonuses.notApplied,
      result: completionsPerHour * xpPerCompletion,
    },
    gpPerHour: goldPerHour(recipe, data, pool, pace, paceBonuses),
    consumedTool: consumedTool(recipe, data),
    supplies: null,
  };
}

function consumedTool({ requirements }: Recipe, data: GameData): GameId | null {
  for (const requirement of requirements) {
    if (requirement.type !== "toolEquipped") continue;
    if (data.items.get(requirement.item)?.tool?.consumable) return requirement.item;
  }
  return null;
}

function confidenceOf(bonuses: RecipeBonuses): Confidence {
  const proven = bonuses.applied.every(({ stat }) => PROVEN_STATS.has(stat));
  return proven && bonuses.notApplied.length === 0 ? "verified" : "estimate";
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
  const hits = expectedHits(Math.ceil(health - 1e-9), double, instant);
  return { hitsPerCompletion: hits, msPerCompletion: hits * hitInterval(recipe, bonuses) };
}

function expectedHits(health: number, double: number, instant: number): number {
  let previous = 0;
  let current = 0;
  for (let left = 1; left <= health; left++) {
    const next = 1 + (1 - instant) * ((1 - double) * current + double * previous);
    previous = current;
    current = next;
  }
  return current;
}

/**
 * Každý úder má šanci kámen rozbít a zároveň ho o stejný díl naruší.
 * Plně narušený kámen se rozbije vždy, proto je průměr lepší než 1 ÷ šance.
 */
function miningPace(recipe: Recipe, bonuses: RecipeBonuses): Pace {
  const base = recipe.products[0]?.chance ?? 1;
  const chance = clamp(base * (1 + bonuses.sum("PercentIncreaseRockBreakChance")));
  const limit = Math.ceil(1 / chance - 1e-9);
  const hits = (1 - (1 - chance) ** limit) / chance;
  return { hitsPerCompletion: hits, msPerCompletion: hits * hitInterval(recipe, bonuses) };
}

/** Úlovek přijde v náhodném čase mezi dolní a horní mezí. */
function fishingPace(recipe: Recipe, bonuses: RecipeBonuses): Pace {
  const shared = 1 + bonuses.sum("PercentInterval");
  const min = recipe.intervalMs.min * (shared + bonuses.sum("PercentMinInterval"));
  const max =
    (recipe.intervalMs.max + bonuses.sum("FlatMaxInterval")) *
    (shared + bonuses.sum("PercentMaxInterval"));
  return { hitsPerCompletion: 1, msPerCompletion: Math.max(1, (min + Math.max(min, max)) / 2) };
}

function hitInterval(recipe: Recipe, bonuses: RecipeBonuses): number {
  const flat = recipe.intervalMs.min + bonuses.sum("FlatInterval");
  return Math.max(1, flat * (1 + bonuses.sum("PercentInterval")));
}

/** Prodejní hodnota kořisti. Vždy odhad, protože část bonusů ke kořisti není započtená. */
function goldPerHour(
  recipe: Recipe & { kind: GatheringKind },
  data: GameData,
  pool: BonusPool,
  { hitsPerCompletion, msPerCompletion }: Pace,
  paceBonuses: Explanation["applied"],
): Explanation | null {
  const bonuses = new RecipeBonuses(pool, recipe);
  let main = 0;
  let extra = 0;
  recipe.products.forEach((product, index) => {
    const price = data.items.get(product.item)?.sellsFor;
    if (price?.id !== GOLD) return;
    const quantity = (product.minQuantity + product.maxQuantity) / 2;
    // Hlavní produkt těžby padá za rozbitý kámen, ne za každý úder.
    const isMain = index === 0 && recipe.kind !== "fishing";
    const chance = isMain ? 1 : product.chance;
    const times = !isMain && product.trigger === "hit" ? hitsPerCompletion : 1;
    const value = price.quantity * times * chance;
    if (isMain) main += value * (quantity + bonuses.sum("FlatProductQuantity"));
    else extra += value * quantity;
  });
  if (main + extra <= 0) return null;
  const base = main + extra;
  const doubling = clamp(bonuses.sum("DoublingChance"));
  bonuses.reportUnused(new Set(["PercentXPGained", ...paceBonuses.map(({ stat }) => stat)]));
  return {
    formulaId: `${recipe.kind}-gp`,
    confidence: "estimate",
    base,
    applied: [...paceBonuses, ...bonuses.applied],
    notApplied: bonuses.notApplied,
    result: (base * (1 + doubling) * HOUR_MS) / msPerCompletion,
  };
}

const clamp = (chance: number): number => Math.min(1, Math.max(0, chance));
