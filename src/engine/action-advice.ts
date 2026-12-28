import type { ActionAdvice, Explanation } from "../contracts/advice.js";
import type { Confidence, GameId, Quantity } from "../contracts/common.js";
import type { GameData, Recipe } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { type BonusPool, RecipeBonuses } from "./bonuses.js";
import { type HuntSetup, huntSetup, withSetup } from "./hunting.js";
import { averageProducts, lootValue } from "./loot.js";
import { clamp } from "./numbers.js";
import { type Pace, paceModel } from "./pace.js";
import { checkRequirements, combineStatuses, techniqueLevel } from "./requirements.js";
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
  "EntryCostPreservationChance",
  "EssenceItemChance",
  "FlatBonfireUnlocked",
  "FlatFishChance",
  "FlatFortune",
  "FlatFortuneUnderSuccess",
  "FlatOnCutItemChance",
  "FlatOnCutItemQuantity",
  "FlatOnHitItemChance",
  "FlatOnHitItemQuantity",
  "FlatProductChance",
  "FlatRareSpeciesChance",
  "IncreasedRareSpeciesChance",
  "FlatProductQuantity",
  "IncreasedProductChance",
  "IncreasedSpecialProductChance",
  "ItemDoublingChance",
  "JunkRerollChance",
  "JunkToGP",
  "KeepObstacleRewardOnFail",
  "PercentCommonLootChance",
  "PercentCurrencyLootChance",
  "PercentCurrencyReward",
  "PercentDamageTaken",
  "PercentEventChance",
  "PercentIngredientCost",
  "PercentKnowledge",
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

/** Lov sedí na historii i s těmito staty, za 3,5 hodiny vyšel čas o 2 % jinak. */
const PROVEN_HUNTING_STATS = new Set([
  "FlatMaxTrackingInterval",
  "FlatTrackingSteps",
  "FlatTrappingSuccessChance",
  "PercentTrappingInterval",
  "PercentXPGained",
  "SkipTrackingStepChance",
]);

/** Spočítá rychlost a zásoby jedné akce. Null, pokud pro ni není model. */
export function actionAdvice(
  original: Recipe,
  state: GameState,
  data: GameData,
  shared: BonusPool,
): ActionAdvice | null {
  const hunt = huntSetup(original, state, data);
  const { recipe, pool } = withSetup(original, shared, hunt);
  const bonuses = new RecipeBonuses(pool, recipe);
  const pace = recipePace(recipe, state, data, bonuses, hunt);
  if (!pace) return null;
  const paceBonuses = [...bonuses.applied];
  const correction = findCorrection(recipe, state);
  const computedXp =
    (recipe.baseExperience + bonuses.sum("FlatXPGained")) *
    (1 + bonuses.sum("PercentXPGained")) *
    (pace.experienceFactor ?? 1) *
    pace.successChance;
  const xpPerCompletion = computedXp * (correction?.factor ?? 1);
  const perHour = HOUR_MS / pace.msPerCompletion;
  bonuses.reportUnused(LOOT_STATS);
  const risks = obstacleRisks(recipe, state);
  bonuses.notApplied.push(...risks);

  const loot = new RecipeBonuses(pool, recipe);
  const cost = averageCost(recipe, loot, pace);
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
      confidence: correction ? "estimate" : confidenceOf(recipe, bonuses),
      base: recipe.baseExperience,
      applied: bonuses.applied,
      notApplied: bonuses.notApplied,
      result: perHour * xpPerCompletion,
    },
    gpPerHour: goldPerHour(recipe, data, loot, pace, paceBonuses, cost),
    consumedTool: consumedTool(recipe, data),
    risky: risks.length > 0,
    supplies: suppliesFor(recipe, cost, pace.msPerCompletion, state),
    correction: correction && { ...correction, computed: perHour * computedXp },
  };
}

/** Oprava přímo pro akci má přednost před opravou pro celý skill. */
function findCorrection({ skill, id }: Recipe, { corrections }: GameState) {
  const own = corrections.filter((entry) => entry.skill === skill);
  const found = own.find(({ recipe }) => recipe === id) ?? own.find(({ recipe }) => !recipe);
  if (!found) return null;
  const { recipe, factor, completions } = found;
  return { recipe, factor, completions };
}

function recipePace(
  recipe: Recipe,
  state: GameState,
  data: GameData,
  bonuses: RecipeBonuses,
  hunt: HuntSetup | null,
) {
  return (
    paceModel(recipe)?.(recipe, bonuses, {
      level: state.skills.find(({ id }) => id === recipe.skill)?.level ?? 1,
      techniqueLevel: (technique) => techniqueLevel(state, technique),
      techniques: data.techniques,
      hunt,
    }) ?? null
  );
}

/** Čas, spotřeba a výtěžek jednoho dokončení. Null, pokud akce teď nejde dělat. */
export function production(
  original: Recipe,
  state: GameState,
  data: GameData,
  shared: BonusPool,
  /** Plánovač cílů počítá i s recepty, které hráč teprve odemkne. */
  { locked = false } = {},
) {
  const results = checkRequirements(original.requirements, state, data);
  if (!locked && combineStatuses(results.map(({ status }) => status)) !== "met") return null;
  const hunt = huntSetup(original, state, data);
  const { recipe, pool } = withSetup(original, shared, hunt);
  const bonuses = new RecipeBonuses(pool, recipe);
  const pace = recipePace(recipe, state, data, bonuses, hunt);
  if (!pace || obstacleRisks(recipe, state).length > 0 || consumedTool(recipe, data)) return null;
  return {
    ms: pace.msPerCompletion,
    cost: averageCost(recipe, bonuses, pace),
    products: averageProducts(recipe, bonuses, pace).map(({ product, quantity }) => ({
      id: product.item,
      quantity: quantity * pace.successChance,
    })),
  };
}

/** Čas ztracený pády výpočet zná, zranění ne. */
function obstacleRisks({ obstacles }: Recipe, state: GameState): Explanation["notApplied"] {
  const risks: Explanation["notApplied"] = [];
  const hard = obstacles.some(
    ({ technique, difficulty }) => technique && techniqueLevel(state, technique) < difficulty,
  );
  if (hard) {
    risks.push({
      source: "Techniky",
      reason: "Na některou překážku máš nízkou techniku. Pády v čase jsou, zranění ne.",
    });
  }
  if (obstacles.some(({ isTrap, technique }) => isTrap || !technique)) {
    risks.push({
      source: "Pasti",
      reason: "Šance na překážkách bez techniky není ověřená a zranění výpočet nezná.",
    });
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

/** Násobí jen kořist, kterou akce dává. Bez ní na výsledku nic nemění. */
const RELATIVE_LOOT_STATS = [
  "IncreasedSpecialProductChance",
  "JunkToGP",
  "PercentCommonLootChance",
  "PercentCurrencyLootChance",
  "PercentCurrencyReward",
  "PercentOnHitItemChance",
  "PercentRareLootChance",
];

/** Kratší interval je ověřený jen u krádeží. */
function confidenceOf({ kind }: Recipe, bonuses: RecipeBonuses): Confidence {
  // Čas lektvarů sedí jen v jednom ze tří úseků historie.
  if (bonuses.scaledByLevel || kind === "herblore") return "estimate";
  const proven = bonuses.applied.every(
    ({ stat }) =>
      PROVEN_STATS.has(stat) ||
      (stat === "PercentInterval" && kind === "thieving") ||
      (PROVEN_HUNTING_STATS.has(stat) && kind === "hunting"),
  );
  return proven && bonuses.notApplied.length === 0 ? "verified" : "estimate";
}

/**
 * Prodejní hodnota kořisti bez prodejní hodnoty spotřebovaných surovin.
 * Vždy odhad, protože pravidla pro kořist nejsou ověřená na historii.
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
  const base = lootValue(recipe, bonuses, pace, priceOf);
  const spent = cost.reduce((sum, { id, quantity }) => sum + priceOf(id) * quantity, 0);
  if (base === 0 && spent === 0) return null;

  const doubling = clamp(bonuses.sum("DoublingChance"));
  const inPace = paceBonuses.map(({ stat }) => stat);
  bonuses.reportUnused(
    new Set(["FlatXPGained", "PercentXPGained", ...RELATIVE_LOOT_STATS, ...inPace]),
  );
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
