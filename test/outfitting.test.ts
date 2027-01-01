import { describe, expect, it } from "vitest";
import type { Goal } from "../src/contracts/advice.js";
import type { Item, Recipe } from "../src/contracts/game-data.js";
import { Scout } from "../src/engine/enemies.js";
import { planGoal } from "../src/engine/goals.js";
import { Outfitter } from "../src/engine/outfitting.js";
import { combat, gear, rat, setUp, sword, weapon } from "./support/combat-data.js";
import { id } from "./support/game-data-source.js";

const ATTACK = id("Attack");
const SMITHING = id("Smithing");
const bread: Item = { ...gear("Bread", "Ring", {}), equipment: null, healing: 50 };
const bar: Item = { ...gear("Bar", "Ring", {}), equipment: null };
const hammer = (level = 1) =>
  weapon("Hammer", "Sword", {
    stats: { AttackInterval: 2400, MeleeStrengthBonus: 200 },
    info: { requirements: [{ type: "level", skill: ATTACK, level }] },
  });
/** K ničemu není, takže se vyrábět nemá. */
const useless = gear("Useless", "Helmet", {});

const forging = (item: Item, ms: number): Recipe => ({
  id: item.id,
  name: item.name,
  skill: SMITHING,
  kind: "artisan",
  category: null,
  subcategory: null,
  location: null,
  baseExperience: 1,
  intervalMs: { min: ms, max: ms },
  brewing: null,
  steps: null,
  ingredients: [{ id: bar.id, quantity: 1 }],
  products: [
    {
      item: item.id,
      minQuantity: 1,
      maxQuantity: 1,
      chance: 1,
      trigger: "completion",
      group: "main",
    },
  ],
  currencyRewards: [],
  requirements: [],
  nodeHealth: null,
  difficulty: null,
  obstacles: [],
  hunt: null,
});

function world({ craftMs = 60_000, bars = 10, level = 1, smelting = true } = {}) {
  const foe = rat();
  const made = hammer(level);
  const stances = new Map(
    [...combat.stances].map(([key, stance]) => [
      key,
      { ...stance, experience: [{ skill: ATTACK, perDamage: 0.4 }] },
    ]),
  );
  const area = {
    id: id("Cave"),
    name: "Cave",
    category: null,
    enemies: [foe.id],
    darkness: 0,
    passives: [],
    effect: null,
    requirements: [],
  };
  const { own, known } = setUp({
    items: [sword, bread, bar],
    amounts: { Bread: 50_000, Bar: bars },
    data: { combat: { ...combat, stances, areas: new Map([[area.id, area]]) } },
  });
  const smelt = { ...forging(bar, 1000), ingredients: [] };
  const recipes = [forging(made, craftMs), forging(useless, 1000), ...(smelting ? [smelt] : [])];
  const data = {
    ...known,
    items: new Map([...known.items, [made.id, made], [useless.id, useless]]),
    recipes: new Map([[SMITHING, new Map(recipes.map((recipe) => [recipe.id, recipe]))]]),
  };
  const skills = [...own.skills, { id: SMITHING, level: 1, experience: 0 }];
  return { state: { ...own, skills }, data };
}
const outfits = (options = {}) => {
  const { state, data } = world(options);
  return new Outfitter(state, data, new Scout(state, data)).outfits(ATTACK, 35);
};

describe("Outfitter", () => {
  it("najde zbraň, která se i s výrobou vyplatí, a zbytečný kus vynechá", () => {
    const [best] = outfits();
    expect(best?.items).toEqual([id("Hammer")]);
    expect(best?.itemsMs).toBeGreaterThan(0);
    expect((best?.itemsMs ?? 0) + (best?.ms ?? 0)).toBeLessThan(best?.todayMs ?? 0);
  });

  it("nenabídne, co se vyrábí déle, než ušetří, na co není materiál nebo level", () => {
    expect(outfits({ craftMs: 1000 * 3_600_000 })).toEqual([]);
    expect(outfits({ bars: 0, smelting: false })).toEqual([]);
    expect(outfits({ level: 99 })).toEqual([]);
  });

  it("plán kus nejdřív vyrobí a pak s ním trénuje", () => {
    const { state, data } = world();
    const goal: Goal = { type: "level", skill: ATTACK, level: 35 };
    const plan = planGoal(state, data, goal);
    if (plan.status !== "planned") throw new Error(plan.reason);
    const [craft, training] = plan.steps.filter(({ done }) => !done);
    expect(craft).toMatchObject({ ready: true, making: { item: id("Hammer"), quantity: 1 } });
    expect(training).toMatchObject({ ready: false, dependsOn: [craft?.id] });
    expect(training?.note).toContain("Nejdřív si pořiď Hammer");
    expect(training?.loadout?.equipment).toContainEqual(
      expect.objectContaining({ item: id("Hammer") }),
    );
  });
});
