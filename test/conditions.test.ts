import { describe, expect, it } from "vitest";
import type { FightCondition } from "../src/contracts/game-data.js";
import { isConditionMet, type Situation } from "../src/engine/conditions.js";
import { id } from "./support/game-data-source.js";

const now: Situation = {
  stance: { id: id("Slash"), style: id("Melee") },
  spell: id("Gust"),
  enemy: id("Rat"),
  area: { id: id("Bog"), category: id("SlayerZones") },
  prayers: [],
  slayerTasks: [{ enemy: id("Bee") }, { enemy: id("Rat") }],
  equipment: [
    { slot: id("Weapon"), item: id("Bow"), quantity: 1, occupiedByOtherSlot: false },
    { slot: id("Offhand"), item: id("Bow"), quantity: 0, occupiedByOtherSlot: true },
    { slot: id("Helmet"), item: null, quantity: 0, occupiedByOtherSlot: false },
  ],
};

describe("isConditionMet", () => {
  it.each<[string, FightCondition, boolean]>([
    ["úkol kteréhokoli mastera", { type: "slayerTask", style: null }, true],
    ["úkol jiným stylem", { type: "slayerTask", style: id("Ranged") }, false],
    ["druh oblasti", { type: "area", area: null, category: id("SlayerZones") }, true],
    [
      "jiná oblast stejného druhu",
      { type: "area", area: id("Cave"), category: id("SlayerZones") },
      false,
    ],
    ["jakákoli modlitba", { type: "prayer", prayer: null }, false],
    ["postoj", { type: "stance", stance: id("Slash") }, true],
    ["styl", { type: "style", style: id("Magic") }, false],
    ["kouzlo", { type: "spell", spell: id("Gust") }, true],
    ["obsazený slot", { type: "slotEquipped", slot: id("Weapon") }, true],
    ["slot zabraný obouruční zbraní", { type: "slotEquipped", slot: id("Offhand") }, false],
    ["prázdný slot", { type: "slotEquipped", slot: id("Helmet") }, false],
  ])("%s", (_, condition, expected) => {
    expect(isConditionMet(condition, now)).toBe(expected);
  });

  it("rozliší konkrétní modlitbu od jakékoli", () => {
    const praying = { ...now, prayers: [id("Focus")] };
    expect(isConditionMet({ type: "prayer", prayer: null }, praying)).toBe(true);
    expect(isConditionMet({ type: "prayer", prayer: id("Focus") }, praying)).toBe(true);
    expect(isConditionMet({ type: "prayer", prayer: id("Rage") }, praying)).toBe(false);
  });

  it("bez úkolu na nepřítele neplatí, ani když nějaký úkol je", () => {
    const other = { ...now, slayerTasks: [{ enemy: id("Bee") }] };
    expect(isConditionMet({ type: "slayerTask", style: null }, other)).toBe(false);
  });

  it("neznámé okolnosti nevydává za splněné ani nesplněné", () => {
    const unknown = { ...now, area: null, equipment: null };
    const category = id("SlayerZones");
    expect(isConditionMet({ type: "area", area: null, category }, unknown)).toBeNull();
    expect(isConditionMet({ type: "slotEquipped", slot: id("Weapon") }, unknown)).toBeNull();
    const unnamed = { ...now, area: { id: id("Bog"), category: null } };
    expect(isConditionMet({ type: "area", area: null, category }, unnamed)).toBeNull();
  });
});
