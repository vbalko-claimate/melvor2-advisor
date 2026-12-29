import { describe, expect, it, vi } from "vitest";
import type { Item } from "../src/contracts/game-data.js";
import type { GameState } from "../src/contracts/game-state.js";
import { Scout } from "../src/engine/enemies.js";
import { PreparationCache } from "../src/engine/goals.js";
import { type ItemCost, type Preparation, Preparer } from "../src/engine/preparation.js";
import {
  combat,
  gear,
  quantities,
  rat,
  setUp,
  sword,
  weapon,
  worn,
} from "./support/combat-data.js";
import { id } from "./support/game-data-source.js";

const HOUR = 3_600_000;
const NEVER = Number.POSITIVE_INFINITY;
const plain: Item = { ...gear("Bread", "Ring", {}), equipment: null, healing: 50 };
const hammer = weapon("Hammer", "Sword", {
  stats: { AttackInterval: 2400, MeleeStrengthBonus: 200 },
});
const useless = gear("Useless", "Ring", {});
/** Má brnění, přes které dnešní meč neprojde. */
const golem = rat({
  id: id("Golem"),
  name: "Golem",
  levels: quantities({ Hitpoints: 20, Attack: 1, Strength: 1, Defence: 1 }),
  stats: quantities({ AttackInterval: 3000, Armour: 60 }),
});

function preparer(prices: Record<string, number>, extra: Item[] = []) {
  const { own, known } = setUp({
    items: [sword, plain],
    amounts: { Bread: 5000 },
    data: { enemies: new Map([[golem.id, golem]]) },
  });
  const items = new Map([
    ...known.items,
    ...[hammer, useless, ...extra].map((i) => [i.id, i] as const),
  ]);
  const areas = new Map([
    [
      id("Cave"),
      {
        id: id("Cave"),
        name: "Cave",
        category: null,
        enemies: [golem.id],
        darkness: 0,
        passives: [],
        effect: null,
        requirements: [],
      },
    ],
  ]);
  const data = { ...known, items, combat: { ...combat, areas } };
  const cost: ItemCost = (item) => prices[item.slice(item.indexOf(":") + 1)] ?? NEVER;
  return new Preparer(own, data, new Scout(own, data), cost);
}

describe("Preparer", () => {
  it("nezávisí na tom, jak rychle počítač zrovna počítá", () => {
    const clock = vi.spyOn(performance, "now");
    expect(preparer({ Hammer: HOUR }).prepare(golem.id, 1)).not.toEqual([]);
    expect(clock).not.toHaveBeenCalled();
    clock.mockRestore();
  });

  it("dnešní sestava na brnění nestačí, silnější zbraň ano", () => {
    const own = preparer({ Hammer: HOUR, Useless: HOUR });
    expect(own.today(golem.id, 1)).toEqual([]);
    const [best] = own.prepare(golem.id, 1);
    // Zbytečný prsten se z přípravy vyhodí.
    expect(best?.items).toEqual([{ id: hammer.id, quantity: 1 }]);
    expect(best?.fight.player.maxHitDealt).toBeGreaterThan(75);
    expect(best?.food?.item).toBe(plain.id);
  });

  it("kvůli pár vteřinám se před jedním soubojem nepřevléká", () => {
    const ring = gear("Power", "Offhand", { stats: { MeleeStrengthBonus: 60 } });
    const today = (kills: number) => {
      const { own, known } = setUp({ items: [sword, plain, ring], amounts: { Bread: 5000 } });
      const { foe } = setUp({ items: [] });
      const state = { ...own, equipment: [worn("Weapon", "Sword")] };
      const data = { ...known, enemies: new Map([[foe.id, foe]]) };
      const [best] = new Preparer(state, data, new Scout(state, data), () => NEVER).today(
        foe.id,
        kills,
      );
      return best?.equipment.flatMap(({ item }) => item ?? []);
    };
    expect(today(1)).toEqual([sword.id]);
    expect(today(1000)).toEqual(expect.arrayContaining([sword.id, ring.id]));
  });

  it("co nejde získat, do přípravy nedá", () => {
    expect(preparer({}).prepare(golem.id, 1)).toEqual([]);
  });

  it("jiný styl, než krok chce, nenabídne", () => {
    expect(preparer({ Hammer: HOUR }).prepare(golem.id, 1, id("Magic"))).toEqual([]);
  });
});

describe("PreparationCache", () => {
  it("hledá znovu až po čtvrt hodině", () => {
    const cache = new PreparationCache();
    let searches = 0;
    const ask = (minutes: number, key = "a") => {
      const savedAt = new Date(minutes * 60_000).toISOString();
      cache.get({ characterId: "x", savedAt } as GameState, key, () => {
        searches += 1;
        return [] as Preparation[];
      });
      return searches;
    };
    expect([ask(0), ask(14), ask(0, "b"), ask(15)]).toEqual([1, 1, 2, 3]);
  });
});
