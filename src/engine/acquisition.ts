import type { ItemSource } from "../contracts/advice.js";
import type { GameId, Quantity } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { production } from "./action-advice.js";
import { type BonusPool, collectBonuses } from "./bonuses.js";
import type { Scout } from "./enemies.js";
import { ownedQuantities } from "./owned.js";
import { checkRequirements, combineStatuses } from "./requirements.js";

const HOUR = 3_600_000;
/** Delší řetěz výroby už nestojí za hledání. */
const MAX_DEPTH = 6;

/** Jeden způsob získání předmětu. */
interface Route {
  source: ItemSource;
  /** Kolik kusů dá jedno provedení, u náhodné kořisti v průměru. */
  yields: number;
  ms: number;
  costs: Quantity[];
}

/** Co hledání potřebuje vědět o soubojích. */
type Fights = Pick<Scout, "locked" | "gear" | "loot">;

export interface Acquisition {
  source: ItemSource;
  missing: Quantity[];
  /** Null, když se čas nedá odhadnout, např. kvůli chybějícím penězům. */
  estimatedMs: number | null;
}

/** Hledá nejrychlejší způsob, jak získat předmět z toho, co má hráč teď odemčené. */
export class Acquirer {
  readonly #state: GameState;
  readonly #data: GameData;
  readonly #scout: Fights;
  readonly #owned: ReadonlyMap<GameId, number>;
  readonly #recipes = new Map<GameId, { skill: GameId; recipe: GameId }[]>();
  readonly #pools = new Map<GameId, BonusPool>();
  readonly #productions = new Map<string, ReturnType<typeof production>>();
  readonly #routes = new Map<GameId, Route[]>();

  constructor(state: GameState, data: GameData, scout: Fights) {
    this.#state = state;
    this.#data = data;
    this.#scout = scout;
    const owned = ownedQuantities(state);
    for (const { id, quantity } of state.currencies) owned.set(id, quantity);
    this.#owned = owned;
    for (const [skill, recipes] of data.recipes) {
      for (const recipe of recipes.values()) {
        for (const item of new Set(recipe.products.map((product) => product.item))) {
          const known = this.#recipes.get(item) ?? [];
          this.#recipes.set(item, [...known, { skill, recipe: recipe.id }]);
        }
      }
    }
  }

  /** Null, když pro předmět není žádný dostupný zdroj. */
  acquire(item: GameId, quantity: number): Acquisition | null {
    const options = this.#sources(item).map((route): Acquisition => {
      const stock = new Map(this.#owned);
      const runs = Math.max(1, quantity / route.yields);
      const whole = route.source.type === "drop" ? runs : Math.ceil(runs - 1e-9);
      const missing = route.costs.flatMap(({ id, quantity: cost }) => {
        const shortage = Math.ceil(cost * whole - (stock.get(id) ?? 0));
        return shortage > 0 ? [{ id, quantity: shortage }] : [];
      });
      const ms = this.#run(route, whole, stock, new Set([item]));
      return { source: route.source, missing, estimatedMs: Number.isFinite(ms) ? ms : null };
    });
    const time = ({ estimatedMs }: Acquisition) => estimatedMs ?? Number.MAX_VALUE;
    const [best] = options.sort((a, b) => time(a) - time(b));
    return best ?? null;
  }

  /** Kolik čeho hráč má, i s penězi. */
  stock(): Map<GameId, number> {
    return new Map(this.#owned);
  }

  /**
   * Za jak dlouho jde sehnat všechno najednou. Nekonečno znamená, že to teď nejde.
   * Co se použije, ze zásob ubude.
   */
  gather(costs: readonly Quantity[], stock = this.stock()): number {
    let ms = 0;
    for (const { id, quantity } of costs) ms += this.#obtain(id, quantity, stock, new Set());
    return ms;
  }

  #run(route: Route, runs: number, stock: Map<GameId, number>, path: ReadonlySet<GameId>): number {
    let ms = route.ms * runs;
    for (const { id, quantity } of route.costs) {
      ms += this.#obtain(id, quantity * runs, stock, path);
      if (!Number.isFinite(ms)) break;
    }
    return ms;
  }

  /** Vezme ze zásob a zbytek obstará. Nekonečno znamená, že to nejde. */
  #obtain(
    item: GameId,
    quantity: number,
    stock: Map<GameId, number>,
    path: ReadonlySet<GameId>,
  ): number {
    const available = stock.get(item) ?? 0;
    stock.set(item, Math.max(0, available - quantity));
    const wanted = quantity - available;
    if (wanted <= 1e-9) return 0;
    if (path.has(item) || path.size >= MAX_DEPTH) return Number.POSITIVE_INFINITY;
    const deeper = new Set([...path, item]);
    let best = { ms: Number.POSITIVE_INFINITY, stock };
    for (const route of this.#sources(item)) {
      const runs = wanted / route.yields;
      // Zdroj, který je pomalejší už bez surovin, není třeba rozpočítávat.
      if (route.ms * runs >= best.ms) continue;
      const own = new Map(stock);
      const ms = this.#run(route, runs, own, deeper);
      if (ms < best.ms) best = { ms, stock: own };
    }
    for (const [id, left] of best.stock) stock.set(id, left);
    return best.ms;
  }

  /** Dostupné zdroje od nejrychlejšího. */
  #sources(item: GameId): Route[] {
    const known = this.#routes.get(item);
    if (known) return known;
    const routes = [...this.#crafts(item), ...this.#offers(item), ...this.#drops(item)].sort(
      (a, b) => a.ms / a.yields - b.ms / b.yields,
    );
    this.#routes.set(item, routes);
    return routes;
  }

  #crafts(item: GameId): Route[] {
    return (this.#recipes.get(item) ?? []).flatMap(({ skill, recipe }) => {
      const result = this.#production(skill, recipe);
      const yields = (result?.products ?? [])
        .filter(({ id }) => id === item)
        .reduce((sum, { quantity }) => sum + quantity, 0);
      if (!result || yields <= 0) return [];
      // Náhodná kořist není výroba, i když pochází z receptu.
      const made = this.#data.recipes
        .get(skill)
        ?.get(recipe)
        ?.products.some((product) => product.item === item && product.group === "main");
      const source = { type: made ? "craft" : "drop", id: recipe, skill } as const;
      return [{ source, yields, ms: result.ms, costs: result.cost }];
    });
  }

  #production(skill: GameId, id: GameId): ReturnType<typeof production> {
    const key = `${skill} ${id}`;
    let result = this.#productions.get(key);
    if (result === undefined) {
      const recipe = this.#data.recipes.get(skill)?.get(id);
      const pool = this.#pools.get(skill) ?? collectBonuses(this.#state, this.#data, skill);
      this.#pools.set(skill, pool);
      result = recipe ? production(recipe, this.#state, this.#data, pool) : null;
      this.#productions.set(key, result);
    }
    return result;
  }

  #offers(item: GameId): Route[] {
    return this.#data.offers.flatMap(({ id, type, items, costs, requirements }) => {
      const yields = items.find((entry) => entry.id === item)?.quantity ?? 0;
      if (yields <= 0) return [];
      const results = checkRequirements(requirements, this.#state, this.#data);
      if (combineStatuses(results.map(({ status }) => status)) !== "met") return [];
      return [{ source: { type, id, skill: null }, yields, ms: 0, costs }];
    });
  }

  /** Jen nepřátelé, které jde porazit bez velkého rizika smrti. */
  #drops(item: GameId): Route[] {
    return [...this.#data.enemies.values()].flatMap((enemy) => {
      if (!enemy.drops.some((drop) => drop.item === item) || this.#scout.locked(enemy)) return [];
      const gear = this.#scout.gear(enemy.id);
      if (!gear || gear.safety === "unsafe") return [];
      const yields = this.#scout
        .loot(enemy, gear)
        .reduce((sum, { id, quantity }) => sum + (id === item ? quantity : 0), 0);
      if (yields <= 0) return [];
      const source = { type: "drop", id: enemy.id, skill: null } as const;
      return [{ source, yields, ms: HOUR / gear.fight.killsPerHour, costs: [] }];
    });
  }
}
