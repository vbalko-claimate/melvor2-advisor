import type { ActionAdvice, Explanation } from "../contracts/advice.js";
import type { Confidence, GameId, Quantity } from "../contracts/common.js";
import type { GameData, Recipe, RecipeKind } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { type BonusPool, RecipeBonuses } from "./bonuses.js";
import { clamp, type Pace, paceModel } from "./pace.js";
import { checkRequirements, combineStatuses } from "./requirements.js";
import { averageCost, suppliesFor } from "./supplies.js";

const HOUR_MS = 3_600_000;
const GOLD: GameId = "MelvorBase:GoldPieces";

/** Bonusy, které mění jen kořist nebo spotřebu, ne XP. */
const LOOT_STATS = new Set([
  "AdditionalProductQuantityChance",
  "AvoidDamageChance",
  "BarItemChance",
  "DamageAvoidanceChance",
  "DoublingChance",
  "EssenceItemChance",
  "FlatFishChance",
  "FlatFortune",
  "FlatFortuneUnderSuccess",
  "FlatOnCutItemChance",
  "FlatOnCutItemQuantity",
  "FlatOnHitItemChance",
  "FlatOnHitItemQuantity",
  "FlatProductQuantity",
  "IncreasedSpecialProductChance",
  "JunkRerollChance",
  "JunkToGP",
  "KeepObstacleRewardOnFail",
  "PercentCommonLootChance",
  "PercentCurrencyLootChance",
  "PercentCurrencyReward",
  "PercentDamageTaken",
  "PercentIngredientCost",
  "PercentOnHitItemChance",
  "PercentProductQuantity",
  "PercentRareLootChance",
  "PreservationChance",
  "PreservationChanceOnFail",
  "SecondSpecialItemChance",
  "StoneItemChance",
]);

/** Staty, se kterými vzorec sedí na historii savů. Jiný započtený stat dělá z výsledku odhad. */
const PROVEN_STATS = new Set([
  "DoubleDamageChance",
  "FlatMaxInterval",
  "FlatProficiency",
  "PercentIncreaseRockBreakChance",
  "PercentXPGained",
  "SkipStepChance",
]);

/** U těchhle akcí je všechna kořist náhodná. */
const WITHOUT_MAIN_PRODUCT = new Set<RecipeKind>(["agility", "fishing", "thieving"]);

/** Spočítá rychlost a zásoby jedné akce. Null, pokud pro ni není model. */
export function actionAdvice(
  recipe: Recipe,
  state: GameState,
  data: GameData,
  pool: BonusPool,
): ActionAdvice | null {
  const model = paceModel(recipe);
  if (!model) return null;
  const level = state.skills.find(({ id }) => id === recipe.skill)?.level ?? 1;
  const bonuses = new RecipeBonuses(pool, recipe);
  const pace = model(recipe, bonuses, level);
  const paceBonuses = [...bonuses.applied];
  const xpPerCompletion =
    recipe.baseExperience * (1 + bonuses.sum("PercentXPGained")) * pace.successChance;
  bonuses.reportUnused(LOOT_STATS);
  const risks = obstacleRisks(recipe, state);
  bonuses.notApplied.push(...risks);

  const loot = new RecipeBonuses(pool, recipe);
  const cost = averageCost(recipe, loot);
  const requirements = checkRequirements(recipe.requirements, state, data);
  return {
    skill: recipe.skill,
    recipe: recipe.id,
    name: recipe.name,
    msPerCompletion: pace.msPerCompletion,
    xpPerCompletion,
    successChance: pace.successChance,
    availability: combineStatuses(requirements.map(({ status }) => status)),
    requirements,
    xpPerHour: {
      formulaId: `${recipe.kind}-xp`,
      confidence: confidenceOf(bonuses),
      base: recipe.baseExperience,
      applied: bonuses.applied,
      notApplied: bonuses.notApplied,
      result: (HOUR_MS / pace.msPerCompletion) * xpPerCompletion,
    },
    gpPerHour: goldPerHour(recipe, data, loot, pace, paceBonuses, cost),
    consumedTool: consumedTool(recipe, data),
    risky: risks.length > 0,
    supplies: suppliesFor(recipe, cost, pace.msPerCompletion, state),
  };
}

const techniqueLevel = (state: GameState, technique: GameId): number =>
  state.techniques.find(({ id }) => id === technique)?.level ?? 1;

/** Kolik času stojí pád, appka neví. Bez pádu sedí součet překážek přesně. */
function obstacleRisks({ obstacles }: Recipe, state: GameState): Explanation["notApplied"] {
  const risks: Explanation["notApplied"] = [];
  const hard = obstacles.some(
    ({ technique, difficulty }) => technique && techniqueLevel(state, technique) < difficulty,
  );
  if (hard) {
    risks.push({
      source: "Techniky",
      reason: "Na některou překážku máš nejspíš nízkou techniku. Pády tě zdrží a výpočet je nezná.",
    });
  }
  if (obstacles.some(({ isTrap }) => isTrap)) {
    risks.push({ source: "Pasti", reason: "Šanci na překonání pasti výpočet nezná." });
  }
  return risks;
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

/**
 * Prodejní hodnota produktů bez prodejní hodnoty spotřebovaných surovin.
 * Vždy odhad, protože část bonusů ke kořisti není započtená.
 */
function goldPerHour(
  recipe: Recipe,
  data: GameData,
  bonuses: RecipeBonuses,
  pace: Pace,
  paceBonuses: Explanation["applied"],
  cost: readonly Quantity[],
): Explanation | null {
  const priceOf = (id: GameId): number => {
    if (id === GOLD) return 1;
    const price = data.items.get(id)?.sellsFor;
    return price?.id === GOLD ? price.quantity : 0;
  };
  let base = 0;
  recipe.products.forEach((product, index) => {
    const price = priceOf(product.item);
    if (price === 0) return;
    // Hlavní produkt těžby padá za rozbitý kámen, ne za každý úder.
    const isMain = index === 0 && !WITHOUT_MAIN_PRODUCT.has(recipe.kind);
    const chance = isMain && recipe.kind === "mining" ? 1 : product.chance;
    const times = !isMain && product.trigger === "hit" ? pace.hitsPerCompletion : 1;
    let quantity = (product.minQuantity + product.maxQuantity) / 2;
    if (isMain) {
      quantity += bonuses.sum("FlatProductQuantity");
      quantity *= 1 + bonuses.sum("PercentProductQuantity");
    }
    base += price * quantity * chance * times;
  });
  for (const { currency, minQuantity, maxQuantity, chance } of recipe.currencyRewards) {
    const quantity = ((minQuantity + maxQuantity) / 2) * (1 + bonuses.sum("PercentCurrencyReward"));
    const lootChance = clamp(chance * (1 + bonuses.sum("PercentCurrencyLootChance")));
    base += priceOf(currency) * quantity * lootChance;
  }
  const spent = cost.reduce((sum, { id, quantity }) => sum + priceOf(id) * quantity, 0);
  if (base === 0 && spent === 0) return null;

  const doubling = clamp(bonuses.sum("DoublingChance"));
  bonuses.reportUnused(new Set(["PercentXPGained", ...paceBonuses.map(({ stat }) => stat)]));
  const ingredients = { source: "Suroviny", stat: "IngredientValue", value: -spent };
  return {
    formulaId: `${recipe.kind}-gp`,
    confidence: "estimate",
    base,
    applied: [...paceBonuses, ...bonuses.applied, ...(spent > 0 ? [ingredients] : [])],
    notApplied: bonuses.notApplied,
    result: ((base * (1 + doubling) * pace.successChance - spent) * HOUR_MS) / pace.msPerCompletion,
  };
}
