import { describe, expect, it } from "vitest";
import type { GameState } from "../src/contracts/index.js";
import { decodeState } from "../src/save-reader/decode-state.js";
import { parseRawSave } from "../src/save-reader/parse-save.js";
import { type SyntheticSave, sampleEntities, writeRawSave } from "./support/save-writer.js";

function stateOf(entities: SyntheticSave["entities"] = sampleEntities()): GameState {
  return decodeState(parseRawSave(writeRawSave({ entities })));
}

describe("decodeState", () => {
  it("přečte skilly, měny a banku", () => {
    const state = stateOf();
    expect(state.diagnostics).toEqual([]);
    expect(state.skills).toEqual([{ id: "MelvorBase:Mining", experience: 1154.5, level: 10 }]);
    expect(state.currencies).toEqual([{ id: "MelvorBase:GoldPieces", quantity: 5_000_000_000 }]);
    expect(state.bank).toEqual([
      { id: "MelvorBase:GoldOre", quantity: 120, tab: 0 },
      { id: "MelvorBase:Coal", quantity: 7, tab: 1 },
    ]);
    expect(state.bankTabs).toEqual(["Vše", "Výroba"]);
    expect(state.activeAction).toEqual({
      entity: "MelvorBase:Mining",
      name: "Gold Ore",
      recipe: null,
    });
  });

  it("rozliší nasazený, sdílený a prázdný slot", () => {
    const { equipment, loadouts } = stateOf();
    const item = "MelvorBase:WillowBoomerang";
    expect(equipment).toEqual([
      { slot: "MelvorBase:Weapon", item, quantity: 230, occupiedByOtherSlot: false },
      { slot: "MelvorBase:Ammo", item, quantity: 0, occupiedByOtherSlot: true },
      { slot: "MelvorBase:Cape", item: null, quantity: 0, occupiedByOtherSlot: false },
    ]);
    expect(loadouts).toEqual([{ id: "MelvorBase:Loadout2", equipment }]);
  });

  it("přečte toolbelt", () => {
    expect(stateOf().toolbelts).toEqual([
      {
        skill: "MelvorBase:Mining",
        slots: [
          { slot: "MelvorBase:Pickaxe", item: "MelvorBase:IronPickaxe" },
          { slot: "MelvorBase:MiningHelmet", item: null },
        ],
        loadouts: [
          {
            id: "MelvorBase:Loadout2",
            slots: [{ slot: "MelvorBase:Pickaxe", item: "MelvorBase:SteelPickaxe" }],
          },
        ],
      },
    ]);
  });

  it("poškozená komponenta nezastaví ostatní", () => {
    const entities = sampleEntities();
    const bank = entities["MelvorBase:Bank"];
    if (bank) bank.components.Inventory = (w) => w.int32(1);
    const state = stateOf(entities);
    expect(state.bank).toEqual([]);
    expect(state.currencies).toHaveLength(1);
    expect(state.diagnostics).toMatchObject([
      { code: "COMPONENT_DECODE_FAILED", path: "MelvorBase:Bank/Inventory" },
    ]);
  });

  it("nepřečtená data ohlásí", () => {
    const entities = sampleEntities();
    const bank = entities["MelvorBase:Bank"];
    if (bank) bank.components.Wallet = (w) => w.int32(0).int32(5);
    expect(stateOf(entities).diagnostics).toMatchObject([
      { code: "COMPONENT_NOT_FULLY_READ", path: "MelvorBase:Bank/Wallet" },
    ]);
  });

  it("chybějící komponentu ohlásí", () => {
    const entities = sampleEntities();
    delete entities["MelvorBase:Combat"];
    expect(stateOf(entities).diagnostics).toMatchObject([
      { code: "COMPONENT_MISSING", path: "MelvorBase:Combat/Equipment" },
    ]);
  });
});
