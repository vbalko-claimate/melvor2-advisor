import { describe, expect, it } from "vitest";
import type { GameState } from "../src/contracts/game-state.js";
import { collectOtherBonuses } from "../src/engine/bonuses.js";
import { type Crew, Scout } from "../src/engine/enemies.js";
import { COMBAT } from "../src/engine/fighters.js";
import { bestGear } from "../src/engine/gear.js";
import { recallGear } from "../src/engine/gear-memo.js";
import { ammo, bow, rat, setUp, sword } from "./support/combat-data.js";
import { id } from "./support/game-data-source.js";

const arrow = ammo("Arrow", "Arrow", 1);
const { own, known, foe } = setUp({ items: [sword, bow, arrow], amounts: { Arrow: 5000 } });
const CRAFT = id("Crafting");
const data = { ...known, recipes: new Map([[CRAFT, new Map()]]) };
const recall = (changes: Partial<GameState> = {}) => {
  const state = { ...own, ...changes };
  const other = collectOtherBonuses(state, data, COMBAT);
  return recallGear(state, data, foe.id, { effort: "quick", other });
};
const withLevel = (skill: string, level: number) => ({
  skills: [
    ...own.skills.filter((entry) => entry.id !== id(skill)),
    { id: id(skill), level, experience: 0 },
  ],
});

describe("recallGear", () => {
  it("ruda v bance ani level výroby hledání nespustí znovu", () => {
    const first = recall();
    expect(first?.styles.length).toBeGreaterThan(0);
    const ore = { id: id("Ore"), quantity: 7, tab: 0 };
    expect(recall({ bank: [...own.bank, ore], savedAt: "2026-02-02T00:00:00.000Z" })).toBe(first);
    const [low, high] = [recall(withLevel("Crafting", 5)), recall(withLevel("Crafting", 6))];
    expect(high).toBe(low);
  });

  it("bojový level, ubylé střelivo i prodaná zbraň ho spustí", () => {
    const first = recall();
    const without = (name: string) => own.bank.filter((entry) => entry.id !== id(name));
    const fewer = own.bank.map((entry) =>
      entry.id === arrow.id ? { ...entry, quantity: 4000 } : entry,
    );
    for (const changes of [
      withLevel("Strength", 60),
      { bank: fewer },
      { bank: without("Sword") },
    ]) {
      const next = recall(changes);
      expect(next).not.toBe(first);
      const state = { ...own, ...changes };
      expect(next).toEqual(bestGear(state, data, foe.id, { effort: "quick" }));
    }
  });
});

describe("Scout.survey", () => {
  const enemies = Array.from({ length: 14 }, (_, index) => rat({ id: id(`Rat${index}`) }));
  const many = { ...data, enemies: new Map(enemies.map((enemy) => [enemy.id, enemy])) };

  it("co pomocníci nestihnou, dopočítá průzkum sám a stejně", () => {
    const asked: number[] = [];
    const lazy: Crew = (state, all, missing) => {
      asked.push(missing.length);
      const [first] = missing;
      return first ? new Map([[first, new Scout(state, all).report(first)]]) : new Map();
    };
    const scout = new Scout(own, many, lazy);
    scout.survey(enemies);
    const alone = new Scout(own, many);
    for (const enemy of enemies) expect(scout.styles(enemy.id)).toEqual(alone.styles(enemy.id));
    // Podruhé už není co zkoumat.
    scout.survey(enemies);
    expect(asked).toEqual([14]);
  });
});
