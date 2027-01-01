import type { Explanation } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type {
  Bonuses,
  BonusSource,
  GameData,
  Modifier,
  Recipe,
  TriggeredEffect,
} from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { checkGuildRank, checkRequirements, combineStatuses } from "./requirements.js";
import { statLabel } from "./stat-labels.js";

/** Bonus se zdrojem čitelným pro hráče. */
export interface ActiveBonus {
  source: string;
  modifier: Modifier;
}

export interface BonusPool {
  active: ActiveBonus[];
  /** Bonusy, u kterých nejde určit, jestli platí. S `location` jen pro akce v ní. */
  uncertain: { source: string; reason: string; location: GameId | null }[];
  /** Bojové efekty se zdrojem čitelným pro hráče. */
  effects: { source: string; use: TriggeredEffect }[];
  /** Zdroje s bojovými efekty, které appka neumí přečíst. */
  unreadEffects: string[];
}

export const COMBAT = "MelvorBase:Combat" as GameId;

/** Globální skupiny statů a stat, kterému u skillu odpovídají. */
export const GLOBAL_STATS: Record<string, string> = {
  GlobalFlatActionInterval: "FlatInterval",
  GlobalFlatXpGained: "FlatXPGained",
  GlobalPercentXpGained: "PercentXPGained",
  GlobalPercentActionInterval: "PercentInterval",
};

const RECIPE_SCOPES: Record<string, (recipe: Recipe) => GameId | null> = {
  Recipe: ({ id }) => id,
  Category: ({ category }) => category,
  Subcategory: ({ subcategory }) => subcategory,
  Location: ({ location }) => location,
  Animal: ({ id }) => id,
  Tool: ({ hunt }) => hunt?.tool ?? null,
  TrapType: ({ hunt }) => hunt?.trapType ?? null,
};

/** Posbírá všechny známé aktivní bonusy pro jeden skill. */
export function collectBonuses(state: GameState, data: GameData, skill: GameId): BonusPool {
  const worn = (skill === COMBAT ? collectOutfitBonuses : collectEquipmentBonuses)(state, data);
  return joined(worn, collectOtherBonuses(state, data, skill));
}

const joined = (a: BonusPool, b: BonusPool): BonusPool => ({
  active: [...a.active, ...b.active],
  uncertain: [...a.uncertain, ...b.uncertain],
  effects: [...a.effects, ...b.effects],
  unreadEffects: [...a.unreadEffects, ...b.unreadEffects],
});

/** Hodnota bonusu po vynásobení úrovní skillu, na kterém závisí. */
export function scaleModifier(modifier: Modifier, state: GameState, count = 1): Modifier {
  const { perLevelOf } = modifier;
  const level = perLevelOf ? state.skills.find(({ id }) => id === perLevelOf)?.level : 1;
  return {
    ...modifier,
    value: modifier.value * count * (level ?? 0),
    unsupportedCondition: modifier.unsupportedCondition || level == null,
  };
}

function startPool(state: GameState) {
  const pool: BonusPool = { active: [], uncertain: [], effects: [], unreadEffects: [] };
  const add = (source: string, { modifiers, effects, unsupportedEffects }: Bonuses, count = 1) => {
    if (unsupportedEffects > 0) pool.unreadEffects.push(source);
    pool.effects.push(...effects.map((use) => ({ source, use })));
    for (const modifier of modifiers) {
      pool.active.push({ source, modifier: scaleModifier(modifier, state, count) });
    }
  };
  return { pool, add };
}

/** Bonusy setů podle počtu nasazených kusů. Vybavení a nářadí se počítají každé zvlášť. */
function addSets(own: ReadonlySet<GameId>, data: GameData, add: (n: string, b: Bonuses) => void) {
  for (const { name, items, tiers } of data.setBonuses) {
    const count = items.filter((id) => own.has(id)).length;
    for (const { itemCount, bonuses } of tiers) {
      if (count >= itemCount) add(`${name} (${itemCount} ks)`, bonuses);
    }
  }
}

/** Jen nasazené vybavení a jeho sety. Hledání sestavy mění právě tuhle část. */
export function collectEquipmentBonuses(state: GameState, data: GameData): BonusPool {
  const { pool, add } = startPool(state);
  const worn = new Set<GameId>();
  for (const { item: id, occupiedByOtherSlot } of state.equipment) {
    const item = id && !occupiedByOtherSlot ? data.items.get(id) : undefined;
    if (!item?.equipment) continue;
    worn.add(item.id);
    add(item.name, item.equipment.bonuses);
  }
  addSets(worn, data, add);
  return pool;
}

/** Co si hráč na souboj bere: vybavení, modlitby a bojový opasek. */
export function collectOutfitBonuses(state: GameState, data: GameData): BonusPool {
  const { pool, add } = startPool(state);
  addToolbelt(state, data, COMBAT, add);
  addPrayers(state, data, add);
  return joined(collectEquipmentBonuses(state, data), pool);
}

type Add = ReturnType<typeof startPool>["add"];

function addToolbelt(state: GameState, data: GameData, skill: GameId, add: Add): void {
  const tools = new Set<GameId>();
  const toolbelt = state.toolbelts.find((entry) => entry.skill === skill);
  for (const { item: id } of toolbelt?.slots ?? []) {
    const item = id ? data.items.get(id) : undefined;
    if (!item?.tool) continue;
    tools.add(item.id);
    add(item.name, item.tool.bonuses);
  }
  if (tools.size > 0) addSets(tools, data, add);
}

function addPrayers(state: GameState, data: GameData, add: Add): void {
  for (const id of state.prayers) {
    const prayer = data.prayers.get(id);
    if (prayer) add(`${prayer.name} (modlitba)`, prayer.bonuses);
  }
}

/** Všechno kromě nasazeného vybavení. Modlitby a opasek do boje sem nepatří, ty se vybírají. */
export function collectOtherBonuses(state: GameState, data: GameData, skill: GameId): BonusPool {
  const { pool, add } = startPool(state);
  const inBank = (id: GameId) => state.bank.some((item) => item.id === id && item.quantity > 0);
  if (skill !== COMBAT) {
    addToolbelt(state, data, skill, add);
    addPrayers(state, data, add);
  }
  // Vybraná návnada i jídlo platí, jen dokud jsou v bance.
  const bait = state.bait && inBank(state.bait) ? data.items.get(state.bait) : undefined;
  if (bait?.bait) add(bait.name, bait.bait);

  for (const { id, quantity } of state.shopPurchases) {
    const purchase = data.shopPurchases.get(id);
    if (purchase) add(`${purchase.name} (obchod)`, purchase.bonuses, quantity);
  }
  for (const id of state.pets) {
    const pet = data.pets.get(id);
    if (pet) add(`${pet.name} (pet)`, pet.bonuses);
  }
  for (const id of state.astrologyNodes) {
    const node = data.astrologyNodes.get(id);
    if (node) add(`${node.name} (astrologie)`, node.bonuses);
  }
  const meal = state.food.find(({ entity }) => entity === skill);
  const food = meal && inBank(meal.item) ? data.items.get(meal.item) : undefined;
  if (food?.food) add(`${food.name} (jídlo)`, food.food);
  for (const { name, location, requirements, bonuses } of data.distractions) {
    if (!bonuses.modifiers.some(({ target }) => target?.entity === skill)) continue;
    const results = checkRequirements(requirements, state, data);
    const status = combineStatuses(results.map((result) => result.status));
    const source = `${name} (rozptýlení)`;
    if (status === "met") add(source, bonuses);
    if (status === "unknown") {
      const reason = "Nejde určit, jestli máš rozptýlení odemčené.";
      pool.uncertain.push({ source, reason, location });
    }
  }
  for (const [guildSkill, guild] of data.guilds) {
    for (const { rank, name, bonuses } of guild.bonuses) {
      if (bonuses.modifiers.length === 0) continue;
      const status = checkGuildRank(guildSkill, rank, state, data);
      const source = `${name} (mastery guild)`;
      if (status === "met") add(source, bonuses);
      if (status === "unknown" && guildSkill === skill) {
        const reason = "Nejde určit, jestli máš potřebnou hodnost.";
        pool.uncertain.push({ source, reason, location: null });
      }
    }
  }
  return pool;
}

interface RelevantBonus {
  source: string;
  stat: string;
  modifier: Modifier;
}

/** Předmět nebo měna, které se součet týká. */
export type BonusSubject = Partial<Record<"Item" | "Currency", GameId>>;

/** Sčítá staty jedné akce a zapisuje, odkud se vzaly. */
export class RecipeBonuses {
  readonly applied: Explanation["applied"] = [];
  readonly notApplied: Explanation["notApplied"];
  /** True, pokud součet obsahuje bonus násobený úrovní. Takový výpočet není ověřený. */
  scaledByLevel = false;
  readonly #relevant: RelevantBonus[] = [];
  /** Bonusy, které už jsou započtené nebo ohlášené. */
  readonly #handled = new Set<RelevantBonus>();

  constructor(pool: BonusPool, recipe: Recipe) {
    this.notApplied = pool.uncertain
      .filter(({ location }) => location === null || location === recipe.category)
      .map(({ source, reason }) => ({ source, reason }));
    for (const { source, modifier } of pool.active) {
      const stat = statFor(modifier, recipe);
      if (stat) this.#relevant.push({ source, stat, modifier });
    }
  }

  /** Součet statu. Opakované volání pro jiný předmět zapíše každý bonus jen jednou. */
  sum(stat: string, subject: BonusSubject = {}): number {
    let total = 0;
    for (const bonus of this.#relevant) {
      const { source, modifier } = bonus;
      if (bonus.stat !== stat) continue;
      // Podmínky popisují souboj, u ostatních akcí je není podle čeho vyhodnotit.
      if (modifier.unsupportedCondition || modifier.condition) {
        this.#refuse(bonus, "platí jen za podmínky, kterou appka nezná.");
        continue;
      }
      const narrowed = modifier.scope.filter(({ dimension }) => !RECIPE_SCOPES[dimension]);
      if (narrowed.some(({ dimension }) => !(dimension in subject))) {
        this.#refuse(bonus, "platí jen pro něco, co appka nerozezná.");
        continue;
      }
      if (narrowed.some(({ dimension, id }) => subject[dimension as keyof BonusSubject] !== id)) {
        continue;
      }
      total += modifier.value;
      if (modifier.perLevelOf) this.scaledByLevel = true;
      if (this.#handled.has(bonus)) continue;
      this.#handled.add(bonus);
      this.applied.push({ source, stat, value: modifier.value });
    }
    return total;
  }

  /** Bonus mimo společný seznam, např. od techniky. Zapíše se jen jednou. */
  extra({ name, bonuses }: BonusSource, stat: string): number {
    let total = 0;
    for (const modifier of bonuses.modifiers) {
      if (modifier.stat.name !== stat) continue;
      total += modifier.value;
      const known = this.applied.some((entry) => entry.source === name && entry.stat === stat);
      if (!known) this.applied.push({ source: name, stat, value: modifier.value });
    }
    return total;
  }

  /** Bonusy k akci, které výpočet nepoužil, ohlásí. `irrelevant` jsou ty, co výsledek nemění. */
  reportUnused(irrelevant: ReadonlySet<string>): void {
    for (const bonus of this.#relevant) {
      if (irrelevant.has(bonus.stat)) continue;
      const forItem = bonus.modifier.scope.some(({ dimension }) => dimension === "Item");
      const reason = forItem
        ? "týká se předmětu, který tahle akce sama nedává."
        : "výpočet s tím zatím neumí.";
      this.#refuse(bonus, reason);
    }
  }

  #refuse(bonus: RelevantBonus, reason: string): void {
    if (this.#handled.has(bonus)) return;
    this.#handled.add(bonus);
    this.notApplied.push({ source: bonus.source, reason: `${statLabel(bonus.stat)}: ${reason}` });
  }
}

/** Název statu, pokud bonus platí pro tento recept. */
function statFor({ stat, target, scope }: Modifier, recipe: Recipe): string | null {
  if (stat.type === null) return GLOBAL_STATS[stat.name] ?? null;
  if (target?.entity !== recipe.skill) return null;
  for (const { dimension, id } of scope) {
    const own = RECIPE_SCOPES[dimension];
    // Neznámý rozsah ohlásí až `sum`, pokud ho výpočet potřebuje.
    if (own && own(recipe) !== id) return null;
  }
  return stat.name;
}
