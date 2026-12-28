import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GameDataLoader } from "../src/game-data/load.js";
import { normalizeGameData } from "../src/game-data/normalize.js";
import { id, type PckOptions, sourceData, writePck } from "./support/game-data-source.js";

const DATA_FILE = "Data/Packages/MelvorBase.json";

describe("normalizeGameData", () => {
  const data = normalizeGameData(sourceData(), "test");
  const recipe = (skill: string, name: string) => data.recipes.get(id(skill))?.get(id(name));

  it("rozliší stejné ID ve dvou skillech", () => {
    expect(recipe("Mining", "Gem")).toMatchObject({
      name: "Gem Vein",
      kind: "mining",
      requirements: [{ type: "level", skill: id("Mining"), level: 30 }],
      products: [{ item: id("RawGem"), chance: 0.05, trigger: "hit" }],
    });
    expect(recipe("Crafting", "Gem")).toMatchObject({
      name: "Gem",
      steps: 3,
      ingredients: [{ id: id("RawGem"), quantity: 2 }],
    });
  });

  it("rozpočítá váhy dropů a přidá odpad", () => {
    const shore = recipe("Fishing", "Shore");
    expect(shore?.intervalMs).toEqual({ min: 4000, max: 10000 });
    const chances = shore?.products.map(({ item, chance }) => [item, chance]);
    expect(chances).toEqual([
      [id("Fish"), expect.closeTo(0.6)],
      [id("RawGem"), expect.closeTo(0.2)],
      [id("Junk"), expect.closeTo(0.2)],
    ]);
  });

  it("přečte měnu u Thieving a součet fází u Herblore", () => {
    expect(recipe("Thieving", "Guard")?.currencyRewards).toEqual([
      { currency: id("GoldPieces"), minQuantity: 8, maxQuantity: 44, chance: 0.7 },
    ]);
    expect(recipe("Herblore", "Potion")).toMatchObject({
      intervalMs: { min: 6500, max: 6500 },
      steps: null,
    });
  });

  it("každou trasu tratě vede jako samostatnou akci", () => {
    expect(recipe("Agility", "Easy")).toMatchObject({
      name: "Climb – Easy Path",
      location: id("Park"),
      baseExperience: 3,
      intervalMs: { min: 4000, max: 4000 },
      products: [{ item: id("RawGem"), minQuantity: 2, maxQuantity: 2, chance: 0.1 }],
    });
    expect(recipe("Agility", "Hard")?.obstacles).toEqual([
      { technique: id("Climbing"), difficulty: 5, isTrap: false },
      { technique: null, difficulty: 0, isTrap: true },
    ]);
  });

  it("přečte souhvězdí s náhradními požadavky a úkoly guildy", () => {
    expect(recipe("Astrology", "Star")).toMatchObject({
      intervalMs: { min: 3000, max: 3000 },
      requirements: [
        { type: "level", level: 1 },
        {
          type: "anyOf",
          options: [
            { type: "level", skill: id("Mining"), level: 8 },
            { type: "level", skill: id("Fishing"), level: 6 },
          ],
        },
      ],
    });
    const tasks = data.guilds.get(id("Astrology"))?.tasks;
    expect(tasks?.map(({ condition }) => condition)).toEqual([
      { type: "astrologyNodes", nodes: [id("StarA1"), id("StarA2")], count: 2 },
      {
        type: "statistic",
        statistic: id("AstrologyTotalStudyActions"),
        object: null,
        value: 9,
      },
    ]);
  });

  it("neznámý požadavek a IsOr zachová jako nepodporované", () => {
    expect(recipe("Thieving", "Guard")?.requirements).toEqual([
      { type: "unsupported", sourceType: id("Neznamy") },
    ]);
    expect(recipe("Crafting", "Gem")?.requirements).toEqual([
      { type: "unsupported", sourceType: id("Level") },
    ]);
  });

  it("přečte vybavení včetně bonusů, které neumí", () => {
    expect(data.items.get(id("Bow"))?.equipment).toMatchObject({
      type: id("Weapon"),
      weaponType: id("Bow"),
      requiredAmmoType: id("Arrows"),
      bonuses: {
        unsupportedEffects: 1,
        modifiers: [
          { stat: { type: null, name: "GlobalPercentXpGained" }, unsupportedCondition: false },
          {
            target: { entity: id("Combat"), component: "Player" },
            scope: [{ dimension: "CombatStyle", id: id("Ranged") }],
            unsupportedCondition: true,
          },
        ],
      },
    });
  });

  it("rozptýlení dostane lokaci místo zástupného textu", () => {
    expect(data.distractions).toMatchObject([
      {
        id: id("Noise"),
        location: id("Town"),
        requirements: [
          { type: "statistic", statistic: id("BankItemFound"), object: id("Fish"), value: 1 },
        ],
        bonuses: {
          modifiers: [
            {
              value: -0.05,
              scope: [{ dimension: "Category", id: id("Town") }],
              perLevelOf: id("Strength"),
              unsupportedCondition: false,
            },
          ],
        },
      },
    ]);
  });

  it("přečte dropy nepřítele", () => {
    expect(data.enemies.get(id("Rat"))?.drops.map(({ chance }) => chance)).toEqual([
      1, 0.125, 0.375,
    ]);
  });

  it("šanci nad 1 omezí a ohlásí", () => {
    expect(recipe("Crafting", "Gem")?.products[0]?.chance).toBe(1);
    expect(data.diagnostics).toMatchObject([{ severity: "info", path: "ArtisanRecipe/Gem" }]);
  });

  it("vadný objekt vynechá a zbytek načte", () => {
    const source = sourceData();
    source.Objects.Item.push({ Id: "Broken" });
    const result = normalizeGameData(source, "test");
    expect(result.items.size).toBe(4);
    expect(result.diagnostics.map(({ path }) => path)).toContain("Item/Broken");
  });
});

describe("GameDataLoader", () => {
  let folder: string;
  let path: string;
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "melvor-"));
    path = join(folder, "game.pck");
  });
  afterEach(() => rm(folder, { recursive: true }));

  const write = (options?: PckOptions, text = JSON.stringify(sourceData())) =>
    writeFile(path, writePck({ "jiny.txt": "abc", [DATA_FILE]: text }, options));

  it("načte data z balíku a drží je, dokud se balík nezmění", async () => {
    await write();
    const loader = new GameDataLoader(path);
    const first = await loader.load();
    expect(first.ok && first.data.items.size).toBe(4);
    expect(await loader.load()).toBe(first);
    await utimes(path, new Date("2026-01-01"), new Date("2026-01-01"));
    const second = await loader.load();
    expect(second.ok).toBe(true);
    expect(second).not.toBe(first);
  });

  it.each<[string, PckOptions]>([
    ["neznámý formát", { format: 9 }],
    ["šifrovaný adresář", { flags: 3 }],
    ["šifrovaný soubor", { fileFlags: 1 }],
    ["poškozený obsah", { corrupt: true }],
  ])("odmítne %s", async (_, options) => {
    await write(options);
    const result = await new GameDataLoader(path).load();
    expect(result).toMatchObject({ ok: false, error: { code: "UNSUPPORTED_PACKAGE" } });
  });

  it("rozliší chybějící balík, cizí soubor a neplatný JSON", async () => {
    const codeOf = async () => {
      const result = await new GameDataLoader(path).load();
      return result.ok ? null : result.error.code;
    };
    expect(await codeOf()).toBe("NOT_FOUND");
    await writeFile(path, Buffer.alloc(200));
    expect(await codeOf()).toBe("UNSUPPORTED_PACKAGE");
    await write({}, "{");
    expect(await codeOf()).toBe("INVALID_DATA");
  });
});
