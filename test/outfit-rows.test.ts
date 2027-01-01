import { describe, expect, it } from "vitest";
import type { FightLoadout } from "../src/contracts/advice.js";
import type { GameState } from "../src/contracts/game-state.js";
import { nameFromId } from "../src/web/format.js";
import { outfitRows } from "../src/web/outfit-rows.js";
import { empty, worn } from "./support/combat-data.js";
import { id } from "./support/game-data-source.js";

const COMBAT = id("Combat");
const potion = (item: string | null) => ({
  slot: id("CombatPotion"),
  item: item === null ? null : id(item),
  quantity: 1,
});
const belt = (item: string | null) => [{ skill: COMBAT, slots: [potion(item)], loadouts: [] }];

const loadout: FightLoadout = {
  style: id("Magic"),
  equipment: [worn("Weapon", "Staff"), { ...worn("Offhand", "Staff"), occupiedByOtherSlot: true }],
  stance: { id: id("Slash"), name: "Slash", weaponType: id("Sword"), preset: id("Stab") },
  spell: id("FireWave"),
  prayers: [id("Protect")],
  toolbelt: [potion("Elixir")],
  aidsLastMs: null,
  food: id("Bread"),
};
const ready = {
  ...empty,
  equipment: loadout.equipment,
  stances: [{ weaponType: id("Sword"), stance: id("Slash") }],
  spell: loadout.spell,
  prayers: loadout.prayers,
  toolbelts: belt("Elixir"),
  food: [{ entity: COMBAT, item: id("Bread") }],
} as GameState;
const rows = (changes: Partial<GameState> = {}, own: Partial<FightLoadout> = {}) =>
  outfitRows({ ...loadout, ...own }, { ...ready, ...changes }, nameFromId);
const differing = (...args: Parameters<typeof rows>) =>
  rows(...args)
    .filter(({ differs }) => differs)
    .map(({ label, wanted, now }) => [label, wanted, now]);

describe("outfitRows", () => {
  it("vypíše celou výbavu, i když se nic neliší", () => {
    expect(rows().map(({ label }) => label)).toEqual([
      "Weapon",
      "Offhand",
      "Postoj",
      "Kouzlo",
      "Modlitby",
      "Opasek: Potion",
      "Jídlo",
    ]);
    expect(differing()).toEqual([]);
  });

  it("každý rozdíl označí a řekne, co je teď", () => {
    const changes: Partial<GameState> = {
      equipment: [worn("Weapon", "Sword"), worn("Offhand", "Shield"), worn("Cape", "Cloak")],
      stances: [],
      spell: null,
      prayers: [],
      toolbelts: belt(null),
      food: [],
    };
    expect(differing(changes)).toEqual([
      ["Weapon", "Staff", "Sword"],
      ["Offhand", "obsazený zbraní", "Shield"],
      ["Cape", "prázdný", "Cloak"],
      ["Postoj", "Slash", "Stab"],
      ["Kouzlo", "Fire Wave", "žádné"],
      ["Modlitby", "Protect", "žádná"],
      ["Opasek: Potion", "Elixir", "prázdný"],
      ["Jídlo", "Bread", "žádné"],
    ]);
  });

  it("nasazené jídlo nevadí, když ho souboj nepotřebuje", () => {
    expect(differing({}, { food: null })).toEqual([]);
  });
});
