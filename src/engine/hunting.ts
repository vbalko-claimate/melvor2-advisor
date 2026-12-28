import type { GameId } from "../contracts/common.js";
import type { GameData, Hunt, Item, Modifier, Recipe } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import type { BonusPool, RecipeBonuses } from "./bonuses.js";
import { clamp, floor } from "./numbers.js";
import { checkRequirements, combineStatuses } from "./requirements.js";

/** Po tolika neúspěšných hledáních se stopy najdou vždy. */
const MAX_FAILED_SURVEYS = 2;
/** Další pokusy už průměr nezmění. */
const MAX_TRAP_ATTEMPTS = 1000;

/** Čím hráč zvíře loví. */
export interface HuntSetup {
  hunt: Hunt;
  /** Null při lovu holýma rukama. */
  trap: Item | null;
  bait: GameId | null;
  journalLevel: number;
  bonuses: BonusPool["active"];
}

/** Null u akcí mimo Hunting. */
export function huntSetup(recipe: Recipe, state: GameState, data: GameData): HuntSetup | null {
  const { hunt } = recipe;
  if (!hunt) return null;
  const known = state.hunting.find(({ animal }) => animal === recipe.id);
  const journalLevel = hunt.hasJournal ? (known?.journalLevel ?? 1) : 1;
  const owned = (id: GameId) => state.bank.some((item) => item.id === id && item.quantity > 0);
  const bait = known?.usesBait && hunt.bait && owned(hunt.bait.item) ? hunt.bait : null;
  const bareHands = canHuntBareHanded(hunt, state, data);
  const trap = bareHands ? null : chooseTrap(hunt, known?.trap ?? null, owned, data);

  const bonuses: BonusPool["active"] = [];
  const add = (source: string, modifiers: readonly Modifier[]) => {
    for (const modifier of modifiers) bonuses.push({ source, modifier });
  };
  const journal = data.journalBonuses.filter(({ level }) => level <= journalLevel);
  add(`Deník zvířete, level ${journalLevel}`, merge(journal.flatMap(({ modifiers }) => modifiers)));
  if (trap?.trap) add(`${trap.name} (past)`, trap.trap.bonuses);
  if (bait) add(`${data.items.get(bait.item)?.name ?? bait.item} (návnada)`, bait.modifiers);
  if (bareHands) add("Lov holýma rukama", hunt.trapless?.modifiers ?? []);
  return { hunt, trap, bait: bait?.item ?? null, journalLevel, bonuses };
}

function canHuntBareHanded({ trapless }: Hunt, state: GameState, data: GameData): boolean {
  if (!trapless) return false;
  const results = checkRequirements(trapless.requirements, state, data);
  return combineStatuses(results.map(({ status }) => status)) === "met";
}

/** Vybraná past, dokud nedojde, pak jiná z banky. Bez pastí ta první, kterou hra nabízí. */
function chooseTrap(
  { trapType }: Hunt,
  selected: GameId | null,
  owned: (id: GameId) => boolean,
  data: GameData,
): Item | null {
  const fitting = [...data.items.values()].filter(({ trap }) => trap?.type === trapType);
  const chosen = fitting.find(({ id }) => id === selected);
  if (chosen && owned(chosen.id)) return chosen;
  return fitting.find(({ id }) => owned(id)) ?? chosen ?? fitting[0] ?? null;
}

/** Deník dává za každý level malý bonus. V rozpisu stačí jejich součet. */
function merge(modifiers: readonly Modifier[]): Modifier[] {
  const byStat = new Map<string, Modifier>();
  for (const modifier of modifiers) {
    const known = byStat.get(modifier.stat.name);
    byStat.set(modifier.stat.name, { ...modifier, value: modifier.value + (known?.value ?? 0) });
  }
  return [...byStat.values()];
}

/** Lov s pastí a návnadou jako surovinami a s bonusy, které platí jen pro tohle zvíře. */
export function withSetup(recipe: Recipe, pool: BonusPool, setup: HuntSetup | null) {
  if (!setup) return { recipe, pool };
  const used = [setup.trap?.id, setup.bait].flatMap((id) => (id ? [{ id, quantity: 1 }] : []));
  return {
    recipe: { ...recipe, ingredients: used },
    pool: { ...pool, active: [...pool.active, ...setup.bonuses] },
  };
}

/** Průměrný lov: hledání stop, stopování a tolik pokusů s pastí, kolik je potřeba. */
export function huntingPace(
  { hunt, trap, journalLevel }: HuntSetup,
  bonuses: RecipeBonuses,
  expectedSteps: (steps: number, skip: number) => number,
) {
  const chance = (base: number, name: string) =>
    clamp(base + bonuses.sum(`Flat${name}Chance`) + base * bonuses.sum(`Increased${name}Chance`));
  const interval = (base: Hunt["trackMs"], name: string) => {
    const flat = bonuses.sum(`Flat${name}Interval`);
    const percent = 1 + bonuses.sum(`Percent${name}Interval`);
    const bound = (value: number, limit: string) =>
      floor(
        (value + flat + bonuses.sum(`Flat${limit}${name}Interval`)) *
          (percent + bonuses.sum(`Percent${limit}${name}Interval`)),
      );
    const min = Math.max(1, bound(base.min, "Min"));
    return (min + Math.max(min, bound(base.max, "Max"))) / 2;
  };

  const surveyMs = Math.max(
    1,
    floor(
      (hunt.surveyMs + bonuses.sum("FlatSurveyInterval")) *
        (1 + bonuses.sum("PercentSurveyInterval")),
    ),
  );
  const missed = 1 - chance(hunt.trackChance, "TrackingSuccess");
  let surveys = 1;
  for (let fails = 1; fails <= MAX_FAILED_SURVEYS; fails++) surveys += missed ** fails;

  const flatSteps = bonuses.sum("FlatTrackingSteps");
  const stepLimit = (base: number, limit: string) =>
    Math.max(1, floor(base + flatSteps + bonuses.sum(`Flat${limit}TrackingSteps`)));
  const minSteps = stepLimit(hunt.steps.min, "Min");
  const maxSteps = Math.max(minSteps, stepLimit(hunt.steps.max, "Max"));
  const skip = clamp(bonuses.sum("SkipTrackingStepChance"));
  let steps = 0;
  for (let count = minSteps; count <= maxSteps; count++) steps += expectedSteps(count, skip);
  steps /= maxSteps - minSteps + 1;

  const caught = chance(hunt.trapChance, "TrappingSuccess");
  // Každý nezdar šanci zvedne. Musí se přičíst před ořezáním na 100 %.
  const learned = (trap?.trap?.failBonuses ?? [])
    .filter(({ stat }) => stat.name === "FlatTrappingSuccessChance")
    .reduce((sum, { value }) => sum + value, 0);
  const again = clamp(bonuses.sum("TrappingReattemptChance"));
  let attempts = 0;
  let pending = 1;
  for (let fails = 0; pending > 1e-9 && fails < MAX_TRAP_ATTEMPTS; fails++) {
    attempts += pending;
    pending *= 1 - clamp(caught + learned * fails);
  }
  const retrack = (attempts - 1) * (1 - again) * expectedSteps(minSteps, skip);

  return {
    hitsPerCompletion: attempts,
    surveysPerCompletion: surveys,
    msPerCompletion:
      surveys * surveyMs +
      (steps + retrack) * interval(hunt.trackMs, "Tracking") +
      attempts * interval(hunt.trapMs, "Trapping"),
    successChance: 1,
    /** Větší kusy dávají víc XP i kořisti. Průměrná velikost roste s levelem deníku. */
    experienceFactor: 0.9 + journalLevel / 100,
  };
}
