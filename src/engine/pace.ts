import type { GameId } from "../contracts/common.js";
import type { BonusSource, Recipe, RecipeKind } from "../contracts/game-data.js";
import type { RecipeBonuses } from "./bonuses.js";
import { type HuntSetup, huntingPace } from "./hunting.js";
import { clamp, floor } from "./numbers.js";

export interface Pace {
  msPerCompletion: number;
  hitsPerCompletion: number;
  /** Šance, že dokončení dá XP a produkt. */
  successChance: number;
  /** Násobek XP, např. za roztříštěný kámen. */
  experienceFactor?: number;
  /** Kolikrát se průměrně hledají stopy. Jen v Huntingu. */
  surveysPerCompletion?: number;
}

export interface PaceContext {
  /** Level skillu, ke kterému akce patří. */
  level: number;
  techniqueLevel: (technique: GameId) => number;
  techniques: ReadonlyMap<GameId, BonusSource>;
  /** Past, návnada a deník. Null mimo Hunting. */
  hunt: HuntSetup | null;
}

type PaceModel = (recipe: Recipe, bonuses: RecipeBonuses, context: PaceContext) => Pace;

/** Posun ve vzorci pro úspěšnost vaření. */
const COOKING_OFFSET = 69;
const THIEVING_OFFSET = 100;
const STUN_MS = 2000;
const TRAP_CHANCE = 0.8;
const MAX_TRAP_CHANCE = 0.95;
/** Překážka bez techniky. */
const PLAIN_OBSTACLE_CHANCE = 0.6;

const MODELS: Partial<Record<RecipeKind, PaceModel>> = {
  woodcutting: woodcuttingPace,
  mining: miningPace,
  fishing: fishingPace,
  artisan: artisanPace,
  cooking: cookingPace,
  thieving: thievingPace,
  firemaking: fixedPace,
  astrology: fixedPace,
  agility: agilityPace,
  herblore: herblorePace,
  hunting: huntPace,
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

/** Zásah ubere 1 zdraví, slabé místo 3 a desetinu zdraví stromu. Dvojité poškození platí na obojí. */
function woodcuttingPace(recipe: Recipe, bonuses: RecipeBonuses): Pace {
  const health = Math.max(
    1,
    ((recipe.nodeHealth ?? 1) + bonuses.sum("FlatMaxHealth")) *
      (1 + bonuses.sum("PercentMaxHealth")),
  );
  const double = clamp(bonuses.sum("DoubleDamageChance"));
  const instant = clamp(bonuses.sum("InstantCutChance"));
  const amount = Math.ceil(health - 1e-9);
  const weak = clamp(bonuses.sum("WeakSpotChance"));
  const weakDamage = 3 + Math.floor(0.1 * amount);
  const outcomes: Outcome[] = [
    [instant, amount],
    [(1 - instant) * weak * double, 2 * weakDamage],
    [(1 - instant) * weak * (1 - double), weakDamage],
    [(1 - instant) * (1 - weak) * double, 2],
    [(1 - instant) * (1 - weak) * (1 - double), 1],
  ];
  return paceOf(expectedHits(amount, outcomes), recipe, bonuses);
}

/**
 * Každý úder má šanci kámen rozbít a zároveň ho o stejný díl naruší.
 * Plně narušený kámen se rozbije vždy, proto je průměr lepší než 1 ÷ šance.
 * Roztříštěný kámen dá dvojnásobek XP.
 */
function miningPace(recipe: Recipe, bonuses: RecipeBonuses): Pace {
  const base = recipe.products[0]?.chance ?? 1;
  const chance = clamp(base * (1 + bonuses.sum("PercentIncreaseRockBreakChance")));
  const damaged = clamp(bonuses.sum("FlatMinimumProspecting"));
  const limit = Math.max(1, Math.ceil((1 - damaged) / chance - 1e-4));
  const pace = paceOf((1 - (1 - chance) ** limit) / chance, recipe, bonuses);
  return { ...pace, experienceFactor: 1 + clamp(bonuses.sum("ShatterChance")) };
}

/** Úlovek přijde v náhodném čase mezi dolní a horní mezí. */
function fishingPace(recipe: Recipe, bonuses: RecipeBonuses): Pace {
  const shared = 1 + bonuses.sum("PercentInterval");
  const min = floor(
    (recipe.intervalMs.min + bonuses.sum("FlatMinInterval")) *
      (shared + bonuses.sum("PercentMinInterval")),
  );
  const max = floor(
    (recipe.intervalMs.max + bonuses.sum("FlatMaxInterval")) *
      (shared + bonuses.sum("PercentMaxInterval")),
  );
  const msPerCompletion = Math.max(1, (min + Math.max(min, max)) / 2);
  return { hitsPerCompletion: 1, msPerCompletion, successChance: 1 };
}

/** Výrobek vznikne po daném počtu kroků. Krok může další přeskočit. */
function artisanPace(recipe: Recipe, bonuses: RecipeBonuses): Pace {
  const skip = clamp(bonuses.sum("SkipStepChance"));
  const steps = Math.max(1, (recipe.steps ?? 1) + bonuses.sum("FlatSteps"));
  return craftingPace(stepsWithSkip(steps, skip), recipe, bonuses);
}

/** Průměrný počet kroků, když krok může další přeskočit. */
const stepsWithSkip = (steps: number, skip: number): number =>
  expectedHits(steps, [
    [skip, 2],
    [1 - skip, 1],
  ]);

/** Pokus trvá vždy stejně, spálené jídlo nedá nic. */
function cookingPace(recipe: Recipe, bonuses: RecipeBonuses, { level }: PaceContext): Pace {
  const proficiency = level + bonuses.sum("FlatProficiency");
  const difficulty = (recipe.difficulty ?? 0) + bonuses.sum("FlatDifficulty");
  const successChance = clamp(
    (COOKING_OFFSET + proficiency) / Math.max(1, COOKING_OFFSET + difficulty),
  );
  return { ...craftingPace(1, recipe, bonuses), successChance };
}

/** Nezdar nedá nic a omráčí. */
function thievingPace(recipe: Recipe, bonuses: RecipeBonuses, { level }: PaceContext): Pace {
  const stealth = floor((level + bonuses.sum("FlatStealth")) * (1 + bonuses.sum("PercentStealth")));
  const perception = floor(
    ((recipe.difficulty ?? 0) + bonuses.sum("FlatPerception")) *
      (1 + bonuses.sum("PercentPerception")),
  );
  const successChance = clamp(
    (THIEVING_OFFSET + stealth) / Math.max(1, THIEVING_OFFSET + perception),
  );
  const stunned = (1 - successChance) * (1 - clamp(bonuses.sum("StunAvoidanceChance")));
  const stunMs = floor(
    (STUN_MS + bonuses.sum("FlatStunInterval")) * (1 + bonuses.sum("PercentStunInterval")),
  );
  const pace = paceOf(1, recipe, bonuses);
  return { ...pace, msPerCompletion: pace.msPerCompletion + stunned * stunMs, successChance };
}

/** Kotlík se připraví jednou a pak se po jedné plní lahvičky. Dokončení je jedna lahvička. */
function herblorePace({ brewing }: Recipe, bonuses: RecipeBonuses): Pace {
  if (!brewing) throw new Error("Lektvaru chybí fáze vaření.");
  const phase = (base: number, name: string) =>
    floor(base * (1 + bonuses.sum(`Percent${name}Interval`)) + bonuses.sum(`Flat${name}Interval`));
  const brew =
    phase(brewing.preparing, "Preparing") +
    phase(brewing.heating, "Heating") +
    phase(brewing.stirring, "Stirring");
  const msPerCompletion = Math.max(1, brew / brewing.bottles + phase(brewing.bottling, "Bottling"));
  return { hitsPerCompletion: 1, msPerCompletion, successChance: 1 };
}

/**
 * Pád vrací na začátek tratě, pokud nevyjde šance zkusit překážku znovu.
 * Průměrná doba z překážky je `own + restart × doba celé tratě`, počítá se odzadu.
 */
function agilityPace(recipe: Recipe, bonuses: RecipeBonuses, context: PaceContext): Pace {
  let own = 0;
  let restart = 0;
  for (const [index, obstacle] of [...recipe.obstacles.entries()].reverse()) {
    const { technique } = obstacle;
    const level = technique ? context.techniqueLevel(technique) : 0;
    const difficulty = Math.max(0, obstacle.difficulty + bonuses.sum("FlatObstacleDifficulty"));
    const mastered = technique && level >= difficulty ? context.techniques.get(technique) : null;
    const sum = (stat: string) =>
      bonuses.sum(stat) + (mastered ? bonuses.extra(mastered, stat) : 0);

    let chance = PLAIN_OBSTACLE_CHANCE;
    if (obstacle.isTrap) {
      chance = Math.min(MAX_TRAP_CHANCE, clamp(TRAP_CHANCE + sum("FlatTrapSuccessChance")));
    } else if (technique) {
      chance = 0.95 ** (Math.max(0, difficulty - level + 1) / 2);
    }
    const flat = obstacle.intervalMs + sum("FlatInterval");
    const interval = Math.max(1, floor(flat * (1 + sum("PercentInterval"))));
    const retry = chance < 1 ? clamp(sum("RepeatFailedObstacleChance")) : 0;
    const settled = 1 - (1 - chance) * retry;
    const attempted = (interval + chance * own) / settled;
    const fallen = (chance * restart + (1 - chance) * (1 - retry)) / settled;
    // Na první překážku se vždy začíná, přeskočit ji nejde.
    const skip = index > 0 ? clamp(sum("SkipObstacleChance")) : 0;
    own = skip * own + (1 - skip) * attempted;
    restart = skip * restart + (1 - skip) * fallen;
  }
  const msPerCompletion = Math.max(1, own / Math.max(1e-9, 1 - restart));
  return { hitsPerCompletion: 1, msPerCompletion, successChance: 1 };
}

function huntPace(_recipe: Recipe, bonuses: RecipeBonuses, { hunt }: PaceContext): Pace {
  if (!hunt) throw new Error("Lovu chybí výbava.");
  return huntingPace(hunt, bonuses, stepsWithSkip);
}

/** Pevné zkrácení se přičítá před procenty. */
function paceOf(hits: number, recipe: Recipe, bonuses: RecipeBonuses): Pace {
  const flat = recipe.intervalMs.min + bonuses.sum("FlatInterval");
  return paceFor(hits, flat * (1 + bonuses.sum("PercentInterval")));
}

/** U výroby a vaření se pevné zkrácení přičítá až po procentech. */
function craftingPace(hits: number, recipe: Recipe, bonuses: RecipeBonuses): Pace {
  const scaled = recipe.intervalMs.min * (1 + bonuses.sum("PercentInterval"));
  return paceFor(hits, scaled + bonuses.sum("FlatInterval"));
}

function paceFor(hits: number, intervalMs: number): Pace {
  const interval = Math.max(1, floor(intervalMs));
  return { hitsPerCompletion: hits, msPerCompletion: hits * interval, successChance: 1 };
}

/** Šance a kolik dílů při ní zásah ubere. */
type Outcome = [chance: number, damage: number];

/** Průměrný počet zásahů, než zbude nula. */
function expectedHits(amount: number, outcomes: readonly Outcome[]): number {
  const hits = [0];
  for (let left = 1; left <= amount; left++) {
    const rest = outcomes.reduce(
      (sum, [chance, damage]) => sum + chance * (hits[Math.max(0, left - damage)] ?? 0),
      0,
    );
    hits.push(1 + rest);
  }
  return hits[amount] ?? 1;
}
