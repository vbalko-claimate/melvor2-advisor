import { describe, expect, it } from "vitest";
import type { GameId } from "../src/contracts/common.js";
import type { GameState } from "../src/contracts/game-state.js";
import { findChores } from "../src/engine/chores.js";
import { passiveAdvice } from "../src/engine/passive.js";
import { skillAdvice, skillCoverage } from "../src/engine/skill-advice.js";
import { normalizeGameData } from "../src/game-data/normalize.js";
import { decodeState } from "../src/save-reader/decode-state.js";
import { parseRawSave } from "../src/save-reader/parse-save.js";
import { id, item, level, sourceData } from "./support/game-data-source.js";
import {
  type BinaryWriter,
  type Component,
  SAVED_AT,
  writeRawSave,
} from "./support/save-writer.js";

const HUNTING = id("Hunting");
const FARMING = id("Farming");
const RANCHING = id("Ranching");
const HOUR = 3_600_000;

const bonus = (skill: string, component: string, name: string, value: number, extra = {}) => ({
  Stat: { StatsType: id(`${skill}Action`), Name: name },
  Value: value,
  LocalContext: { Component: { Entity: id(skill), Component: component }, ...extra },
});

function source() {
  const base = sourceData();
  const items = [
    item("Net", {
      [id("HuntingTrap")]: { Type: id("NetType"), Bonuses: [], FailBonuses: [] },
    }),
    item("Seed"),
    item("Garlic"),
    item("Grain"),
    item("Meat"),
  ];
  return {
    ...base,
    EntityConfig: { ...base.EntityConfig, [HUNTING]: { Animals: [{ Id: id("Toad") }] } },
    Objects: {
      ...base.Objects,
      Item: [...base.Objects.Item, ...items],
      HuntingLocation: [{ Id: "Swamp", DisplayName: "Swamp", BaseSurveyInterval: 10_000 }],
      HuntingAnimal: [
        {
          Id: "Toad",
          DisplayName: "Toad",
          Location: id("Swamp"),
          TrapType: id("NetType"),
          BaseExperience: 100,
          LogToJournal: true,
          BaseMinTrackingSteps: 4,
          BaseMaxTrackingSteps: 4,
          BaseMinTrackInterval: 1000,
          BaseMaxTrackInterval: 3000,
          BaseMinTrapInterval: 5000,
          BaseMaxTrapInterval: 5000,
          BaseTrackSuccessChance: 0.5,
          BaseTrapSuccessChance: 0.5,
          Products: [{ Item: id("Meat"), Quantity: 1, Chance: 1 }],
          RareSpecies: [],
          BaseRareSpeciesChance: 0,
        },
      ],
      FarmingCategory: [
        {
          Id: "Allotments",
          DisplayName: "Allotments",
          CanWater: true,
          AttractsDisease: true,
          AttractsPests: false,
          DiseaseValueAdjuster: 5,
          PestValueAdjuster: 5,
          WateringModifierTemplate: [
            bonus("Farming", "Passive", "FlatDiseaseProtection", 5, {
              Plot: "Placeholder:Placeholder",
            }),
          ],
        },
      ],
      FarmingPlot: [
        { Id: "Plot1", DisplayName: "Plot 1", Category: id("Allotments") },
        { Id: "Plot2", DisplayName: "Plot 2", Category: id("Allotments") },
      ],
      FarmingRecipe: [
        {
          Id: "Garlic",
          DisplayName: "Garlic",
          Category: id("Allotments"),
          BaseExperience: 60,
          BaseInterval: 3 * HOUR,
          Product: { Item: id("Garlic"), Quantity: 50 },
          Ingredients: { Items: [{ Item: id("Seed"), Quantity: 3 }], Currencies: [] },
          Requirements: [],
          DiseaseValueAdjuster: 10,
          PestValueAdjuster: 0,
          AttractsDisease: true,
          AttractsPests: false,
          Regrows: 0,
          RegrowInterval: 0,
        },
      ],
      RanchingAnimal: [
        {
          Id: "Pig",
          DisplayName: { Singular: "Pig", Plural: "Pigs" },
          BaseExperience: 40,
          PurchaseCosts: {
            Items: [],
            Currencies: [{ Currency: id("GoldPieces"), Quantity: 3000 }],
          },
          LifespanInterval: 100 * HOUR,
          BaseVariantInterval: 10 * HOUR,
          ProductInterval: HOUR,
          BaseVariant: id("PigChild"),
          Products: [{ Item: id("Meat"), Quantity: 6 }],
          Eats: [{ Item: id("Grain"), Quantity: 30 }],
          Requirements: [level("Ranching", 35)],
        },
      ],
      RanchingAnimalVariant: [
        {
          Id: "PigChild",
          DisplayName: "Child",
          SelfBonuses: [
            {
              ...bonus("Ranching", "Passive", "PercentXPGained", -0.5),
              FromContext: {
                Type: id("RanchingAction"),
                Data: {
                  Component: { Entity: RANCHING, Component: "Passive" },
                  Animal: null,
                },
              },
            },
          ],
        },
        { Id: "PigAdult", DisplayName: "Adult", SelfBonuses: [] },
      ],
      RanchingEnclosure: [
        { Id: "PenI", Animals: [id("Pig")], AnimalLimit: 3, Requirements: [] },
        {
          Id: "PenII",
          Animals: [id("Pig")],
          AnimalLimit: 9,
          Requirements: [level("Ranching", 90)],
        },
      ],
    },
  };
}

const data = normalizeGameData(source(), "test");
const decode = (entity: GameId, components: Record<string, Component>) =>
  decodeState(parseRawSave(writeRawSave({ entities: { [entity]: { components } } })));
const empty = decodeState(parseRawSave(writeRawSave({ entities: {} })));
const withLevel = (skill: GameId, own: number, changes: Partial<GameState> = {}): GameState => ({
  ...empty,
  skills: [{ id: skill, level: own, experience: 1_000_000 }],
  ...changes,
});

describe("čtení skillů na pozadí ze savu", () => {
  it("přečte záhony a čas dozrání", () => {
    const plot = (state: number, more: (w: BinaryWriter) => void) => (w: BinaryWriter) => {
      w.bytes(new Uint8Array(5)).uint8(1).string(id("Garlic")).uint8(0).uint8(0).int32(state);
      more(w);
    };
    const state = decode(FARMING, {
      Passive: (w) =>
        w
          .uint8(0)
          .int64(6000n)
          .int32(4)
          .string(id("Plot1"))
          .block(
            plot(2, (inner) => inner.string(id("Garlic")).bytes(new Uint8Array(9)).int64(9600n)),
          )
          .string(id("Plot2"))
          .block(plot(3, (inner) => inner.string(id("Garlic"))))
          .string(id("Plot3"))
          .block(plot(1, () => {}))
          .string(id("Plot4"))
          .block(plot(0, () => {})),
    });
    const ready = new Date(Date.parse(SAVED_AT) + 60_000).toISOString();
    expect(state.farmPlots.map(({ status, readyAt }) => [status, readyAt])).toEqual([
      ["growing", ready],
      ["ready", null],
      ["empty", null],
    ]);
  });

  it("přečte zvířata v ohradách", () => {
    const state = decode(RANCHING, {
      Passive: (w) =>
        w
          .bytes(new Uint8Array(61))
          .int64(0n)
          .int32(2)
          .string(id("Land1"))
          .block((land) =>
            land
              .uint8(1)
              .uint8(1)
              .string(id("PenI"))
              .block((pen) =>
                pen
                  .bytes(new Uint8Array(29))
                  .int32(1)
                  .string(id("Pig"))
                  .block((pig) => pig.bytes(new Uint8Array(30)).string(id("PigChild"))),
              ),
          )
          .string(id("Land2"))
          .block((land) => land.uint8(0).uint8(0)),
    });
    expect(state.ranchAnimals).toEqual([{ animal: id("Pig"), variant: id("PigChild") }]);
    expect(state.diagnostics.filter(({ path }) => path.includes("Ranching"))).toEqual([]);
  });
});

describe("Hunting", () => {
  const toad = (changes: Partial<GameState> = {}) =>
    skillAdvice(withLevel(HUNTING, 50, changes), data, HUNTING, "xpPerHour")?.actions[0];

  it("spočítá průměrný lov i s nezdary", () => {
    // Hledání 1,75 × 10 s, stopování 4 × 2 s, 2 pokusy po 5 s a po nezdaru znovu 4 kroky.
    expect(toad()?.msPerCompletion).toBeCloseTo(17_500 + 8000 + 10_000 + 8000, 0);
    expect(toad()?.xpPerCompletion).toBeCloseTo(91);
  });

  it("level deníku zvedne XP", () => {
    const hunting = [{ animal: id("Toad"), journalLevel: 11, trap: null, usesBait: false }];
    expect(toad({ hunting })?.xpPerCompletion).toBeCloseTo(101);
  });

  it("oprava z měření změní XP a zůstane vidět původní výpočet", () => {
    const plain = toad()?.xpPerHour.result ?? 0;
    const correction = { recipe: id("Toad"), factor: 1.2, completions: 500 };
    const fixed = toad({ corrections: [{ skill: HUNTING, ...correction }] });
    expect(fixed?.xpPerHour).toMatchObject({ confidence: "estimate" });
    expect(fixed?.xpPerHour.result).toBeCloseTo(plain * 1.2);
    expect(fixed?.correction?.computed).toBeCloseTo(plain);
  });
});

describe("passiveAdvice", () => {
  it("skilly na pozadí mají vlastní skupinu", () => {
    expect(skillCoverage(data).passive).toEqual([FARMING, RANCHING]);
    expect(passiveAdvice(empty, data, HUNTING)).toBeNull();
  });

  it("u plodin počítá se zálivkou, chorobami a intervalem sklizně", () => {
    const state = withLevel(FARMING, 50, {
      farmPlots: [
        { plot: id("Plot1"), crop: id("Garlic"), status: "growing", readyAt: SAVED_AT },
        { plot: id("Plot2"), crop: null, status: "empty", readyAt: null },
      ],
    });
    const now = passiveAdvice(state, data, FARMING);
    expect(now).toMatchObject({ runningXpPerHour: 20, groups: [{ slots: 2 }] });
    const [garlic] = now?.groups[0]?.options ?? [];
    // Choroby 5 + 10, zálivka chrání před 5, takže zbude 90 % úrody.
    expect(garlic?.products).toEqual([{ id: id("Garlic"), quantity: 45 }]);
    const later = passiveAdvice(state, data, FARMING, 4 * HOUR);
    expect(later?.groups[0]?.options[0]?.xpPerHour.result).toBeCloseTo(15);
  });

  it("u zvířat rozpočítá dětství na celý život a vezme dostupnou ohradu", () => {
    const state = withLevel(RANCHING, 50, {
      ranchAnimals: [
        { animal: id("Pig"), variant: id("PigChild") },
        { animal: id("Pig"), variant: id("PigAdult") },
      ],
    });
    const advice = passiveAdvice(state, data, RANCHING);
    expect(advice?.runningXpPerHour).toBeCloseTo(60);
    expect(advice?.running.map(({ status, count }) => [status, count])).toEqual([
      ["child", 1],
      ["adult", 1],
    ]);
    const [pig] = advice?.groups[0]?.options ?? [];
    expect(pig).toMatchObject({ capacity: 3, availability: "met", lifespanMs: 100 * HOUR });
    expect(pig?.xpPerHour.result).toBeCloseTo(38);
  });
});

describe("findChores: záhony", () => {
  const ripeAt = Date.parse(SAVED_AT);
  const plots = (bank: GameState["bank"] = []) =>
    withLevel(FARMING, 50, {
      bank,
      farmPlots: [
        { plot: id("Plot1"), crop: id("Garlic"), status: "growing", readyAt: SAVED_AT },
        { plot: id("Plot2"), crop: null, status: "empty", readyAt: null },
      ],
    });
  const kinds = (now: number, excludedSkills: GameId[] = []) =>
    findChores(plots(), data, { excludedSkills, now }).map(({ kind }) => kind);

  it("úrodu ohlásí, až dozraje, i když je save starší", () => {
    expect(kinds(ripeAt - 1)).toEqual(["sow"]);
    expect(kinds(ripeAt)).toEqual(["harvest", "sow"]);
    expect(kinds(ripeAt, [FARMING])).toEqual([]);
  });

  it("na prázdný záhon navrhne jen to, na co jsou suroviny", () => {
    const detail = (bank: GameState["bank"]) =>
      findChores(plots(bank), data, { excludedSkills: [], now: 0 })[0]?.detail;
    const seeds = data.farming.crops.get(id("Garlic"))?.recipe.ingredients ?? [];
    expect(seeds.length).toBeGreaterThan(0);
    expect(detail([])).toContain("nemáš suroviny");
    expect(detail(seeds.map((seed) => ({ ...seed, tab: 0 })))).toContain("Garlic");
  });
});
