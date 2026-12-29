import { describe, expect, it } from "vitest";
import type { GameData } from "../src/contracts/game-data.js";
import type { Acquirer } from "../src/engine/acquisition.js";
import { Supplier } from "../src/engine/fight-supplies.js";
import { empty } from "./support/combat-data.js";
import { id } from "./support/game-data-source.js";

describe("Supplier", () => {
  it("střelivo za vyšší level doplňuje, jen když ho plán stejně získá", () => {
    const data = { items: new Map() } as unknown as GameData;
    const nothing = { acquire: () => null } as unknown as Acquirer;
    const supplier = new Supplier({ ...empty, bank: [] }, data, nothing);
    const fight = { damageTakenPerKill: 0, killsPerHour: 10 };
    const uses = [{ id: id("Hammer"), quantity: 5 }];
    expect(supplier.forFight(fight, uses, 1)).toEqual({
      perKill: [],
      stock: [],
      isComplete: false,
    });
    // S rezervou 20 %, a k tomu zásoba na dvě hodiny.
    expect(supplier.forFight(fight, uses, 1, new Set([id("Hammer")]))).toEqual({
      perKill: [{ id: id("Hammer"), quantity: 6 }],
      stock: [{ id: id("Hammer"), quantity: 100 }],
      isComplete: true,
    });
  });
});
