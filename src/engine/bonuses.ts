import type { Explanation } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { Bonuses, GameData, Modifier, Recipe } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { checkGuildRank } from "./requirements.js";
import { statLabel } from "./stat-labels.js";

/** Bonus se zdrojem čitelným pro hráče. */
interface ActiveBonus {
  source: string;
  modifier: Modifier;
}

export interface BonusPool {
  active: ActiveBonus[];
  notApplied: Explanation["notApplied"];
}

/** Globální skupiny statů a stat, kterému u skillu odpovídají. */
const GLOBAL_STATS: Record<string, string> = {
  GlobalPercentXpGained: "PercentXPGained",
  GlobalPercentActionInterval: "PercentInterval",
};

const RECIPE_SCOPES: Record<string, (recipe: Recipe) => GameId | null> = {
  Recipe: ({ id }) => id,
  Category: ({ category }) => category,
  Subcategory: ({ subcategory }) => subcategory,
  Location: ({ location }) => location,
};

/** Posbírá všechny známé aktivní bonusy pro jeden skill. */
export function collectBonuses(state: GameState, data: GameData, skill: GameId): BonusPool {
  const pool: BonusPool = { active: [], notApplied: [] };
  const add = (source: string, { modifiers }: Bonuses, count = 1) => {
    for (const modifier of modifiers) {
      const scaled = count === 1 ? modifier : { ...modifier, value: modifier.value * count };
      pool.active.push({ source, modifier: scaled });
    }
  };

  const worn = new Set<GameId>();
  for (const { item: id, occupiedByOtherSlot } of state.equipment) {
    const item = id && !occupiedByOtherSlot ? data.items.get(id) : undefined;
    if (!item?.equipment) continue;
    worn.add(item.id);
    add(item.name, item.equipment.bonuses);
  }
  const toolbelt = state.toolbelts.find((entry) => entry.skill === skill);
  for (const { item: id } of toolbelt?.slots ?? []) {
    const item = id ? data.items.get(id) : undefined;
    if (!item?.tool) continue;
    worn.add(item.id);
    add(item.name, item.tool.bonuses);
  }
  for (const { name, items, tiers } of data.setBonuses) {
    const count = items.filter((id) => worn.has(id)).length;
    for (const { itemCount, bonuses } of tiers) {
      if (count >= itemCount) add(`${name} (${itemCount} ks)`, bonuses);
    }
  }
  const bait = state.bait ? data.items.get(state.bait) : undefined;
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
  for (const [guildSkill, guild] of data.guilds) {
    for (const { rank, name, bonuses } of guild.bonuses) {
      if (bonuses.modifiers.length === 0) continue;
      const status = checkGuildRank(guildSkill, rank, state, data);
      const source = `${name} (mastery guild)`;
      if (status === "met") add(source, bonuses);
      if (status === "unknown" && guildSkill === skill) {
        pool.notApplied.push({ source, reason: "Nejde určit, jestli máš potřebnou hodnost." });
      }
    }
  }
  return pool;
}

/** Sčítá staty jedné akce a zapisuje, odkud se vzaly. */
export class RecipeBonuses {
  readonly applied: Explanation["applied"] = [];
  readonly notApplied: Explanation["notApplied"];
  readonly #relevant: { source: string; stat: string; modifier: Modifier }[] = [];
  readonly #used = new Set<string>();

  constructor(pool: BonusPool, recipe: Recipe) {
    this.notApplied = [...pool.notApplied];
    for (const { source, modifier } of pool.active) {
      const stat = statFor(modifier, recipe);
      if (stat) this.#relevant.push({ source, stat, modifier });
    }
  }

  sum(stat: string): number {
    this.#used.add(stat);
    let total = 0;
    for (const { source, stat: name, modifier } of this.#relevant) {
      if (name !== stat) continue;
      if (modifier.unsupportedCondition) {
        this.notApplied.push({
          source,
          reason: `${statLabel(stat)}: platí jen za podmínky, kterou appka nezná.`,
        });
        continue;
      }
      if (modifier.scope.some(({ dimension }) => !RECIPE_SCOPES[dimension])) {
        this.notApplied.push({
          source,
          reason: `${statLabel(stat)}: platí jen pro něco, co appka nerozezná.`,
        });
        continue;
      }
      total += modifier.value;
      this.applied.push({ source, stat, value: modifier.value });
    }
    return total;
  }

  /** Bonusy k akci, které výpočet nepoužil, ohlásí. `irrelevant` jsou ty, co výsledek nemění. */
  reportUnused(irrelevant: ReadonlySet<string>): void {
    for (const { source, stat } of this.#relevant) {
      if (this.#used.has(stat) || irrelevant.has(stat)) continue;
      this.notApplied.push({ source, reason: `${statLabel(stat)}: výpočet s tím zatím neumí.` });
    }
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
