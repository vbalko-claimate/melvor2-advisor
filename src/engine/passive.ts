import type {
  Explanation,
  PassiveAdvice,
  PassiveOption,
  PassivePlace,
} from "../contracts/advice.js";
import type { GameId, Quantity } from "../contracts/common.js";
import type { Crop, GameData, Modifier, RanchAnimal } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { type BonusPool, collectBonuses, RecipeBonuses } from "./bonuses.js";
import { plainName } from "./names.js";
import { clamp, floor } from "./numbers.js";
import { checkRequirements, combineStatuses } from "./requirements.js";

const HOUR = 3_600_000;
export const GOLD: GameId = "MelvorBase:GoldPieces";
export const FARMING: GameId = "MelvorBase:Farming";
export const RANCHING: GameId = "MelvorBase:Ranching";

/** Staty, které nemění XP ani úrodu, nebo je appka vypisuje zvlášť. */
const OTHER_STATS = new Set([
  "CompostPreservationChance",
  "EnclosureMaintenanceSkipChance",
  "PercentAutomationCost",
  "PercentLifespanInterval",
  "PercentMaintenanceInterval",
]);

/** Přehled skillu, který roste na pozadí. Null pro ostatní skilly. */
export function passiveAdvice(
  state: GameState,
  data: GameData,
  skill: GameId,
  visitMs: number | null = null,
): PassiveAdvice | null {
  if (skill === FARMING) return farmingAdvice(state, data, visitMs);
  return skill === RANCHING ? ranchingAdvice(state, data) : null;
}

export const passiveSkills = (data: GameData): GameId[] => [
  ...(data.farming.crops.size > 0 ? [FARMING] : []),
  ...(data.ranching.animals.size > 0 ? [RANCHING] : []),
];

function farmingAdvice(state: GameState, data: GameData, visitMs: number | null): PassiveAdvice {
  const { categories, crops, plots } = data.farming;
  const pool = collectBonuses(state, data, FARMING);
  const all = [...crops.values()].map((crop) => cropOption(crop, state, data, pool, visitMs));
  const running = state.farmPlots.map(({ plot, crop, status, readyAt }): PassivePlace => {
    const known = plots.get(plot);
    const content = crop && status !== "empty" ? (crops.get(crop)?.recipe.name ?? crop) : null;
    return { id: plot, name: known?.name ?? plainName(plot), content, status, count: 1, readyAt };
  });
  const runningXpPerHour = state.farmPlots
    .filter(({ status }) => status === "growing")
    .reduce((sum, { crop }) => {
      const known = crop && crops.get(crop);
      return sum + (known ? cropOption(known, state, data, pool, null).xpPerHour.result : 0);
    }, 0);
  return {
    skill: FARMING,
    visitMs,
    running,
    runningXpPerHour,
    groups: [...categories.values()].flatMap(({ id, name }) => {
      const options = all.filter((option) => crops.get(option.id)?.recipe.category === id);
      if (options.length === 0) return [];
      const slots = state.farmPlots.filter(({ plot }) => plots.get(plot)?.category === id).length;
      return [{ id, name, slots, options: options.sort(byBenefit) }];
    }),
    unreadSources: ["hnojivo", "odměny z úkolů mastery guild", "cena automatické setby"],
  };
}

/** Zálivku má hráč zadarmo, takže s ní výpočet počítá vždy. */
function cropOption(
  { recipe, regrows, regrowMs, disease, pests }: Crop,
  state: GameState,
  data: GameData,
  shared: BonusPool,
  visitMs: number | null,
): PassiveOption {
  const watering = data.farming.categories.get(recipe.category ?? recipe.id)?.watering ?? [];
  const bonuses = new RecipeBonuses(withOwn(shared, "Zálivka", watering), recipe);
  const grow = (ms: number) =>
    Math.max(1, floor((ms + bonuses.sum("FlatInterval")) * (1 + bonuses.sum("PercentInterval"))));
  const growMs = grow(recipe.intervalMs.min);
  const xp = experienceOf(recipe.baseExperience, bonuses);
  const harvests = 1 + regrows;
  // Úroda čeká, dokud pro ni hráč nepřijde.
  const wait = (ms: number) => (visitMs ? Math.ceil(ms / visitMs) * visitMs : ms);
  const cycleMs = wait(growMs) + (regrows > 0 ? regrows * wait(grow(regrowMs)) : 0);
  const perHour = (harvests * HOUR) / cycleMs;
  const xpPerHour = explain("farming-xp", recipe.baseExperience, bonuses, xp * perHour, "verified");

  const loot = new RecipeBonuses(withOwn(shared, "Zálivka", watering), recipe);
  const loss =
    Math.max(0, disease - loot.sum("FlatDiseaseProtection")) +
    Math.max(0, pests - loot.sum("FlatPestProtection"));
  const doubling = 1 + clamp(loot.sum("DoublingChance"));
  const products = recipe.products.map(({ item, minQuantity }) => {
    const raised =
      (minQuantity + loot.sum("FlatProductQuantity", { Item: item })) *
      (1 + loot.sum("PercentProductQuantity", { Item: item })) *
      (1 - loss / 100);
    return { id: item, quantity: Math.max(1, floor(raised)) * doubling };
  });
  const kept = clamp(loot.sum("PreservationChance"));
  const costs = recipe.ingredients.map(({ id, quantity }) => ({
    id,
    quantity: (quantity * (1 - kept)) / harvests,
  }));
  return {
    ...common(recipe, state, data),
    growMs,
    lifespanMs: null,
    capacity: null,
    xpPerHour,
    gpPerHour: goldPerHour(data, loot, products, costs, perHour, 0),
    products,
    costs,
    price: [],
  };
}

function ranchingAdvice(state: GameState, data: GameData): PassiveAdvice {
  const { animals, variants } = data.ranching;
  const pool = collectBonuses(state, data, RANCHING);
  const running = new Map<string, PassivePlace>();
  let runningXpPerHour = 0;
  const owned = state.ranchLands.flatMap(({ animals }) => animals);
  for (const { animal, variant } of owned) {
    const known = animals.get(animal);
    if (!known) continue;
    const status = variant === known.child ? "child" : "adult";
    const place = running.get(`${animal} ${status}`) ?? {
      id: animal,
      name: known.recipe.name,
      content: null,
      status,
      count: 0,
      readyAt: null,
    };
    place.count++;
    running.set(`${animal} ${status}`, place);
    const own = variants.get(variant);
    const bonuses = new RecipeBonuses(
      withOwn(pool, own?.name ?? plainName(variant), own?.modifiers ?? []),
      known.recipe,
    );
    runningXpPerHour +=
      (experienceOf(known.recipe.baseExperience, bonuses) * HOUR) / productInterval(known, bonuses);
  }
  const options = [...animals.values()].map((animal) => animalOption(animal, state, data, pool));
  return {
    skill: RANCHING,
    visitMs: null,
    running: [...running.values()],
    runningXpPerHour,
    groups: [
      {
        id: RANCHING,
        name: "Zvířata",
        slots: owned.length,
        options: options.sort(byBenefit),
      },
    ],
    unreadSources: ["spokojenost zvířat a pamlsky", "vzácné druhy zvířat", "údržba ohrad"],
  };
}

/** Průměr za celý život zvířete, tedy i s dětstvím, kdy dává míň. */
function animalOption(
  animal: RanchAnimal,
  state: GameState,
  data: GameData,
  pool: BonusPool,
): PassiveOption {
  const { recipe, child, matureMs, lifespanMs, price } = animal;
  const lived = new RecipeBonuses(pool, recipe);
  const life = Math.max(
    1,
    (lifespanMs + lived.sum("FlatLifespanInterval")) * (1 + lived.sum("PercentLifespanInterval")),
  );
  // Bonus mláděte rozpočítaný na celý život.
  const childhood = Math.min(1, matureMs / life);
  const young = (data.ranching.variants.get(child)?.modifiers ?? []).map((modifier) => ({
    ...modifier,
    value: modifier.value * childhood,
  }));
  const own = withOwn(pool, `Dětství (${Math.round(childhood * 100)} % života)`, young);
  const bonuses = new RecipeBonuses(own, recipe);
  const interval = productInterval(animal, bonuses);
  const perHour = HOUR / interval;
  const xp = experienceOf(recipe.baseExperience, bonuses) * perHour;
  const xpPerHour = explain("ranching-xp", recipe.baseExperience, bonuses, xp, "verified");

  const loot = new RecipeBonuses(own, recipe);
  const doubling = 1 + clamp(loot.sum("DoublingChance"));
  const products = recipe.products.map(({ item, minQuantity }) => ({
    id: item,
    quantity:
      Math.max(
        0,
        (minQuantity + loot.sum("FlatProductQuantity", { Item: item })) *
          (1 + loot.sum("PercentProductQuantity", { Item: item })),
      ) *
      doubling *
      perHour,
  }));
  const kept = clamp(loot.sum("FoodPreservationChance"));
  const slower = Math.max(0.01, 1 + loot.sum("PercentFoodConsumptionInterval"));
  const costs = recipe.ingredients.map(({ id, quantity }) => {
    const eaten = (quantity + loot.sum("FlatEatsQuantity")) * (1 + loot.sum("PercentEatsQuantity"));
    return { id, quantity: (Math.max(1, floor(eaten)) * (1 - kept)) / slower };
  });
  const upkeep = (price.find(({ id }) => id === GOLD)?.quantity ?? 0) / (life / HOUR);
  return {
    ...common(recipe, state, data),
    growMs: matureMs,
    lifespanMs: life,
    capacity: capacityFor(recipe.id, state, data),
    xpPerHour,
    gpPerHour: goldPerHour(data, loot, products, costs, 1, upkeep),
    products,
    costs,
    price,
  };
}

/** Kolik zvířat pojme největší ohrada, kterou hráč může postavit. Jinak ta nejmenší. */
function capacityFor(animal: GameId, state: GameState, data: GameData): number | null {
  const fitting = data.ranching.enclosures.filter(({ animals }) => animals.includes(animal));
  const open = fitting.filter(({ requirements }) => {
    const results = checkRequirements(requirements, state, data);
    return combineStatuses(results.map(({ status }) => status)) === "met";
  });
  if (open.length > 0) return Math.max(...open.map(({ limit }) => limit));
  return fitting.length > 0 ? Math.min(...fitting.map(({ limit }) => limit)) : null;
}

const productInterval = ({ recipe }: RanchAnimal, bonuses: RecipeBonuses): number =>
  Math.max(
    1,
    floor(
      (recipe.intervalMs.min + bonuses.sum("FlatProductInterval")) *
        (1 + bonuses.sum("PercentProductInterval")),
    ),
  );

const experienceOf = (base: number, bonuses: RecipeBonuses): number =>
  Math.max(0, (base + bonuses.sum("FlatXPGained")) * (1 + bonuses.sum("PercentXPGained")));

const withOwn = (pool: BonusPool, source: string, modifiers: readonly Modifier[]): BonusPool => ({
  ...pool,
  active: [...pool.active, ...modifiers.map((modifier) => ({ source, modifier }))],
});

function common(recipe: Crop["recipe"], state: GameState, data: GameData) {
  const requirements = checkRequirements(recipe.requirements, state, data);
  const availability = combineStatuses(requirements.map(({ status }) => status));
  return { id: recipe.id, name: recipe.name, requirements, availability };
}

function explain(
  formulaId: string,
  base: number,
  bonuses: RecipeBonuses,
  result: number,
  confidence: Explanation["confidence"],
): Explanation {
  const { applied, notApplied } = bonuses;
  return { formulaId, confidence, base, applied, notApplied, result };
}

/** Úroda bez osiva nebo krmení. Vždy odhad, choroby a spokojenost zvířat ho mění. */
function goldPerHour(
  data: GameData,
  bonuses: RecipeBonuses,
  products: readonly Quantity[],
  costs: readonly Quantity[],
  perHour: number,
  upkeep: number,
): Explanation | null {
  const value = (list: readonly Quantity[]) =>
    list.reduce((sum, { id, quantity }) => {
      const price = data.items.get(id)?.sellsFor;
      return sum + (price?.id === GOLD ? price.quantity * quantity : 0);
    }, 0);
  const base = value(products);
  const spent = value(costs);
  if (base === 0 && spent === 0) return null;
  bonuses.reportUnused(
    new Set([...OTHER_STATS, "FlatXPGained", "PercentXPGained", "PercentInterval"]),
  );
  return explain("passive-gp", base, bonuses, (base - spent) * perHour - upkeep, "estimate");
}

/** Od nejlepší dostupné volby. U zvířat rozhoduje celá ohrada, protože místa na pozemku je málo. */
function byBenefit(a: PassiveOption, b: PassiveOption): number {
  const locked = ({ availability }: PassiveOption) => (availability === "unmet" ? 1 : 0);
  const value = ({ xpPerHour, capacity }: PassiveOption) => xpPerHour.result * (capacity ?? 1);
  return locked(a) - locked(b) || value(b) - value(a) || a.id.localeCompare(b.id);
}
