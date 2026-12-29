import type { FightEstimate } from "../contracts/advice.js";
import type { GameId, Quantity } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import type { Acquirer } from "./acquisition.js";
import { COMBAT } from "./fighters.js";
import { ownedQuantities } from "./owned.js";

const HOUR = 3_600_000;
/** Rezerva jídla, protože jednotlivý souboj může dopadnout hůř než průměr. */
export const FOOD_RESERVE = 1.5;
/** Kolik run a střeliva se počítá navíc. */
const AMMO_RESERVE = 1.2;
/** Pod touhle zásobou nad rámec soubojů se doplňuje. Bez dozoru se s menší začít nedá. */
const LOW_MS = HOUR;
/** Na kolik se doplňuje. Rozdíl brání tomu, aby se výroba a souboj střídaly po pár minutách. */
const REFILL_MS = 2 * HOUR;

/** Spotřeba na jeden souboj a zásoba navíc, která má v bance zůstat. */
export interface FightSupplies {
  perKill: Quantity[];
  stock: Quantity[];
  /** Všechno, co souboj spotřebuje, jde doplnit. */
  isComplete: boolean;
}

type Consumed = Pick<FightEstimate, "damageTakenPerKill" | "killsPerHour">;

/** Ví, co postava v boji spotřebuje a co z toho jde teď vyrobit nebo sehnat. */
export class Supplier {
  readonly #state: GameState;
  readonly #data: GameData;
  readonly #acquirer: Acquirer;
  readonly #owned: ReadonlyMap<GameId, number>;
  readonly #obtainable = new Map<GameId, boolean>();
  #food: GameId | null | undefined;

  constructor(state: GameState, data: GameData, acquirer: Acquirer) {
    this.#state = state;
    this.#data = data;
    this.#acquirer = acquirer;
    this.#owned = ownedQuantities(state);
  }

  /** Kořist z boje se nepočítá, na zásoby by se muselo bojovat. */
  isObtainable(item: GameId): boolean {
    let known = this.#obtainable.get(item);
    if (known === undefined) {
      const found = this.#acquirer.acquire(item, 1);
      known = found !== null && found.estimatedMs !== null && found.source.type !== "drop";
      this.#obtainable.set(item, known);
    }
    return known;
  }

  /** Jídlo, které jde doplňovat: nasazené, jinak to, které vyléčí nejvíc za čas výroby. */
  food(): GameId | null {
    if (this.#food !== undefined) return this.#food;
    const worn = this.#state.food.find(({ entity }) => entity === COMBAT)?.item;
    if (worn && this.#healing(worn) > 0 && this.isObtainable(worn)) {
      this.#food = worn;
      return worn;
    }
    let best: { id: GameId; msPerHealing: number } | null = null;
    for (const { id, healing } of this.#data.items.values()) {
      if (!healing || healing <= 0 || !this.isObtainable(id)) continue;
      // Větší dávka, aby nevyhrálo jídlo, na které zbyla v bance jedna surovina.
      const ms = this.#acquirer.acquire(id, BATCH)?.estimatedMs;
      const msPerHealing = ms == null ? Number.POSITIVE_INFINITY : ms / healing;
      if (msPerHealing < (best?.msPerHealing ?? Number.POSITIVE_INFINITY)) {
        best = { id, msPerHealing };
      }
    }
    this.#food = best?.id ?? null;
    return this.#food;
  }

  /** Za jak dlouho jde dodělat jídlo na tolik poškození. Null, když to nejde. */
  mealMs(damage: number): number | null {
    const food = this.food();
    if (!food) return null;
    const missing = Math.ceil(damage / this.#healing(food)) - (this.#owned.get(food) ?? 0);
    return missing > 0 ? (this.#acquirer.acquire(food, missing)?.estimatedMs ?? null) : 0;
  }

  /** `kills` je předem známý počet soubojů, 0 u náhodné kořisti. */
  forFight(
    fight: Consumed,
    uses: readonly Quantity[],
    kills: number,
    /** Kusy, které plán teprve získá. Doplnit půjdou, i když na ně hráč teď nemá level. */
    prepared: ReadonlySet<GameId> = new Set(),
  ): FightSupplies {
    const food = this.food();
    const eaten = food ? fight.damageTakenPerKill / this.#healing(food) : 0;
    const all = [
      ...uses.map(({ id, quantity }) => ({ id, quantity, reserve: AMMO_RESERVE })),
      ...(food && eaten > 0 ? [{ id: food, quantity: eaten, reserve: FOOD_RESERVE }] : []),
    ];
    const consumed = all.filter(({ id }) => prepared.has(id) || this.isObtainable(id));
    return {
      isComplete:
        consumed.length === all.length && (food !== null || fight.damageTakenPerKill <= 0),
      // Co na známý počet soubojů stačí, to se v plánu hledat nemusí.
      perKill: consumed.flatMap(({ id, quantity, reserve }) => {
        const each = quantity * reserve;
        const isCovered = kills > 0 && (this.#owned.get(id) ?? 0) >= each * kills;
        return isCovered ? [] : [{ id, quantity: each }];
      }),
      stock: consumed.flatMap(({ id, quantity, reserve }) => {
        const perMs = (quantity * fight.killsPerHour) / HOUR;
        const left = (this.#owned.get(id) ?? 0) - quantity * reserve * kills;
        return left < perMs * LOW_MS ? [{ id, quantity: Math.ceil(perMs * REFILL_MS) }] : [];
      }),
    };
  }

  /** Jak dlouho potrvá doplnit všechno na daný počet soubojů. */
  missingMs(fight: Consumed, uses: readonly Quantity[], kills: number): number {
    const { perKill } = this.forFight(fight, uses, kills);
    return this.#acquirer.gather(
      perKill.map(({ id, quantity }) => ({ id, quantity: Math.ceil(quantity * kills) })),
    );
  }

  #healing(item: GameId): number {
    return this.#data.items.get(item)?.healing ?? 0;
  }
}

/** Kolik kusů se porovnává při výběru jídla. */
const BATCH = 500;
