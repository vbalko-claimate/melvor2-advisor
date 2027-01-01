import { describe, expect, it } from "vitest";
import type { GameState } from "../src/contracts/index.js";
import { decodeState } from "../src/save-reader/decode-state.js";
import { parseRawSave } from "../src/save-reader/parse-save.js";
import {
  type BinaryWriter,
  type SyntheticSave,
  sampleEntities,
  writeRawSave,
} from "./support/save-writer.js";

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
          { slot: "MelvorBase:Pickaxe", item: "MelvorBase:IronPickaxe", quantity: 1 },
          { slot: "MelvorBase:MiningHelmet", item: null, quantity: 0 },
        ],
        loadouts: [
          {
            id: "MelvorBase:Loadout2",
            slots: [{ slot: "MelvorBase:Pickaxe", item: "MelvorBase:SteelPickaxe", quantity: 1 }],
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

  it("přečte zdroje bonusů a statistiky", () => {
    const entities = sampleEntities();
    const mining = entities["MelvorBase:Mining"];
    if (!mining) throw new Error("chybí Mining");
    const counter = (done: number) => (w: BinaryWriter) =>
      w.uint8(1).string("0").int32(10).float64(5).uint8(done);
    Object.assign(mining.components, {
      Pets: (w: BinaryWriter) =>
        w
          .int32(2)
          .string("MelvorBase:Caramel")
          .block((pet) => pet.uint8(1).uint8(0))
          .string("MelvorBase:Pippa")
          .block((pet) => pet.uint8(0).uint8(0)),
      MasteryGuild: (w: BinaryWriter) =>
        w
          .uint8(1)
          .string("MelvorBase:Easy")
          .int32(5)
          .string("MelvorBase:Done")
          .block(counter(1))
          .string("MelvorBase:Open")
          .block(counter(0))
          .string("MelvorBase:Level")
          .block((task) => task.uint8(0).uint8(1))
          .string("MelvorBase:Once")
          .block((task) => task.uint8(0).uint8(0))
          .string("MelvorBase:Reset")
          .block((task) => counter(0)(task).uint8(1)),
      Statistics: (w: BinaryWriter) =>
        w
          .int32(1)
          .string("MelvorBase:MiningTotalTimeSpent")
          .block((value) => value.float64(1500))
          .int32(1)
          .string("MelvorBase:MiningItemsGained")
          .block((group) => group.int32(1).float64(7).string("MelvorBase:Coal"))
          .int32(0),
    });
    entities["MelvorBase:Shop"] = {
      components: {
        Shop: (w) => w.bytes(new Uint8Array(11)).int32(1).int32(3).string("MelvorBase:Reel"),
      },
    };
    entities["MelvorBase:Fishing"] = {
      components: {
        Experience: (w) => w.float64(0),
        BaitComponent: (w) => w.uint8(1).string("MelvorBase:Worm"),
        Food: (w) => w.uint8(1).string("MelvorBase:Trout").bytes(new Uint8Array(16)),
      },
    };
    entities["MelvorBase:Agility"] = {
      components: {
        Experience: (w) => w.float64(0),
        Techniques: (w) =>
          w
            .int32(1)
            .string("MelvorBase:Climbing")
            .block((b) => b.float64(124)),
      },
    };
    entities["MelvorBase:Slayer"] = {
      components: {
        Experience: (w) => w.float64(0),
        Tasks: (w) =>
          w
            .int32(2)
            .string("MelvorBase:Kuren")
            .int32(91)
            .uint8(1)
            .string("MelvorBase:Rat")
            .int32(60)
            .int32(5)
            .bytes(Uint8Array.from([0, 1]))
            .int32(2)
            .string("KurenBlock1")
            .int32(2)
            .uint8(1)
            .uint8(1)
            .string("MelvorBase:Cow")
            .string("KurenBlock2")
            .int32(2)
            .bytes(new Uint8Array(2))
            // Master bez úkolu.
            .string("MelvorBase:Hans")
            .int32(66)
            .uint8(0)
            .bytes(new Uint8Array(10))
            .int32(0)
            .uint8(1)
            .string("MelvorBase:Kuren"),
      },
    };
    entities["MelvorBase:Astrology"] = {
      components: {
        Experience: (w) => w.float64(0),
        Action: (w) =>
          w
            .bytes(new Uint8Array(16))
            .int32(1)
            .string("MelvorBase:Terra")
            .int32(0)
            .float64(66)
            .int32(1)
            .string("MelvorBase:TerraA1")
            .int32(1)
            .string("MelvorBase:TerraMajor1")
            .uint8(1),
      },
    };
    expect(stateOf(entities)).toMatchObject({
      diagnostics: [],
      pets: ["MelvorBase:Caramel"],
      completedGuildTasks: ["MelvorBase:Done", "MelvorBase:Level"],
      shopPurchases: [{ id: "MelvorBase:Reel", quantity: 3 }],
      bait: "MelvorBase:Worm",
      slayerTasks: [
        {
          master: "MelvorBase:Kuren",
          enemy: "MelvorBase:Rat",
          killed: 5,
          total: 60,
          active: true,
        },
      ],
      food: [{ entity: "MelvorBase:Fishing", item: "MelvorBase:Trout" }],
      techniques: [{ id: "MelvorBase:Climbing", experience: 124, level: 2 }],
      astrologyNodes: ["MelvorBase:TerraA1", "MelvorBase:TerraMajor1"],
      constellations: [{ id: "MelvorBase:Terra", knowledge: 66 }],
      statistics: [
        {
          skill: "MelvorBase:Mining",
          timeSpentMs: 1500,
          values: [
            { statistic: "MelvorBase:MiningTotalTimeSpent", object: null, value: 1500 },
            { statistic: "MelvorBase:MiningItemsGained", object: "MelvorBase:Coal", value: 7 },
          ],
        },
      ],
    });
  });
  it("přečte postup questů včetně rozpracovaného úkolu", () => {
    const task = (w: BinaryWriter, id: string, progress: number[], state: number) =>
      w.string(id).block((b) => {
        b.int32(progress.length);
        for (const [index, value] of progress.entries()) {
          b.string(String(index)).block((g) =>
            g
              .float64(value)
              .uint8(value >= 5 ? 1 : 0)
              .uint8(0),
          );
        }
        b.bytes(new Uint8Array(3)).int32(state);
      });
    const quests = (w: BinaryWriter) =>
      w
        .int32(2)
        .string("MelvorBase:MQ1")
        .block((q) => q.int32(3).int32(0))
        .string("MelvorBase:MQ2")
        .block((q) =>
          q
            .int32(1)
            .int32(1)
            .string("0")
            .block((s) => {
              s.int32(2);
              task(s, "0", [5], 2);
              task(s, "1", [2], 1);
              s.uint8(1).int32(1);
            }),
        )
        .bytes(new Uint8Array(9));
    const state = stateOf({ "MelvorBase:Quests": { components: { Quests: quests } } });
    expect(state.quests).toEqual([
      { quest: "MelvorBase:MQ1", status: "complete", steps: [] },
      {
        quest: "MelvorBase:MQ2",
        status: "active",
        steps: [
          {
            id: "0",
            done: false,
            tasks: [
              { id: "0", done: true, goals: [{ id: "0", progress: 5, done: true }] },
              { id: "1", done: false, goals: [{ id: "0", progress: 2, done: false }] },
            ],
          },
        ],
      },
    ]);
    expect(state.diagnostics.filter(({ path }) => path?.includes("Quests"))).toEqual([]);
  });
  it("přečte postoje za tahem každého druhu a kouzlo", () => {
    const turns: ((w: BinaryWriter) => BinaryWriter)[] = [
      (w) => w.int32(0).uint8(0),
      (w) => w.int32(1).uint8(1).string("MelvorBase:Normal").bytes(new Uint8Array(29)),
      (w) => w.int32(2).uint8(0).string("MelvorBase:Stun").int32(3),
    ];
    for (const turn of turns) {
      for (const hits of [[], ["MelvorBase:Slash", "MelvorBase:Accurate"]]) {
        const { stances, spell, diagnostics } = stateOf({
          "MelvorBase:Combat": {
            components: {
              Player: (w: BinaryWriter) => {
                const health = w.block((b) => b.int32(482)).block((b) => b.int32(0));
                turn(health.block((b) => b.bytes(new Uint8Array(13))));
                w.bytes(new Uint8Array(12)).int32(hits.length);
                for (const stance of hits) w.string(stance);
                return w
                  .uint8(0)
                  .int32(1)
                  .string("MelvorBase:Sword")
                  .string("MelvorBase:Slash")
                  .int32(1)
                  .string("MelvorBase:Loadout1")
                  .string("MelvorBase:Slash");
              },
              MagicSpells: (w: BinaryWriter) =>
                w.uint8(1).string("MelvorBase:FireWave").bytes(new Uint8Array(7)),
            },
          },
        });
        expect(stances).toEqual([{ weaponType: "MelvorBase:Sword", stance: "MelvorBase:Slash" }]);
        expect(spell).toBe("MelvorBase:FireWave");
        expect(diagnostics.filter(({ path }) => path?.endsWith("Player"))).toEqual([]);
      }
    }
  });

  it("vylosovaný vzácný druh nerozhodí návnadu", () => {
    const hunt = (species: string | null) => (w: BinaryWriter) => {
      w.bytes(new Uint8Array(12)).uint8(1).string("MelvorBase:Snare").uint8(1);
      if (species) w.uint8(1).string(species);
      else w.uint8(0);
      return w.int32(1).uint8(1).bytes(new Uint8Array(10));
    };
    for (const species of [null, "MelvorBase:RareFox"]) {
      const { hunting } = stateOf({
        "MelvorBase:Hunting": {
          components: {
            Journal: (w: BinaryWriter) =>
              w
                .int32(1)
                .string("MelvorBase:Fox")
                .block((b) => b.uint8(1).float64(0)),
            Action: (w: BinaryWriter) =>
              w.bytes(new Uint8Array(14)).int32(1).string("MelvorBase:Fox").block(hunt(species)),
          },
        },
      });
      expect(hunting).toMatchObject([{ trap: "MelvorBase:Snare", usesBait: true }]);
    }
  });

  it("nečitelné postoje ohlásí", () => {
    const entities = {
      "MelvorBase:Combat": { components: { Player: (w: BinaryWriter) => w.int32(7) } },
    };
    const { stances, diagnostics } = stateOf(entities);
    expect(stances).toEqual([]);
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: "COMPONENT_DECODE_FAILED",
        path: "MelvorBase:Combat/Player",
      }),
    );
  });

  it("přečte jen běžící modlitby", () => {
    const entities = {
      "MelvorBase:Combat": {
        components: {
          Prayer: (w: BinaryWriter) =>
            w
              .int32(4)
              .string("MelvorBase:Prayer1")
              .block((slot) =>
                slot
                  .uint8(1)
                  .string("MelvorBase:Guard")
                  .uint8(1)
                  .int32(1)
                  .string("MelvorBase:Guard"),
              )
              .string("MelvorBase:Prayer4")
              .block((slot) =>
                slot.uint8(1).string("MelvorBase:Idle").uint8(1).int32(0).string("MelvorBase:Idle"),
              )
              .string("MelvorBase:Prayer2")
              .block((slot) => slot.uint8(1).string("MelvorBase:Fury").uint8(0))
              .string("MelvorBase:Prayer3")
              .block((slot) => slot.uint8(0).uint8(0)),
        },
      },
    };
    expect(stateOf(entities).prayers).toEqual(["MelvorBase:Guard"]);
  });

  it("oheň hoří, jen když je zapnutý a zbývá mu čas", () => {
    const lit = (timeLeft: number, active: number) =>
      stateOf({
        "MelvorBase:Firemaking": {
          components: {
            Experience: (w: BinaryWriter) => w.float64(0),
            Bonfire: (w: BinaryWriter) =>
              w
                .int32(1_728_000)
                .int32(timeLeft)
                .uint8(1)
                .uint8(1)
                .string("MelvorBase:Normal")
                .uint8(active),
          },
        },
      }).bonfireLit;
    expect(lit(0, 0)).toBe(false);
    expect(lit(200, 0)).toBe(false);
    expect(lit(0, 1)).toBe(false);
    expect(lit(200, 1)).toBe(true);
  });
});
