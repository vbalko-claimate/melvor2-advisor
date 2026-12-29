import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GameDataLoader } from "../src/game-data/load.js";
import { normalizeGameData } from "../src/game-data/normalize.js";
import { id, level, type PckOptions, sourceData, writePck } from "./support/game-data-source.js";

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

  it("přečte měnu u Thieving a čas na lahvičku u Herblore", () => {
    expect(recipe("Thieving", "Guard")?.currencyRewards).toEqual([
      { currency: id("GoldPieces"), minQuantity: 8, maxQuantity: 44, chance: 0.7 },
    ]);
    expect(recipe("Herblore", "Potion")).toMatchObject({
      intervalMs: { min: 1100, max: 1100 },
      brewing: { preparing: 1000, heating: 2000, stirring: 3000, bottling: 500, bottles: 10 },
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
      { technique: id("Climbing"), difficulty: 5, isTrap: false, intervalMs: 2000 },
      { technique: null, difficulty: 0, isTrap: true, intervalMs: 1000 },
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

  it("neznámý požadavek zachová jako nepodporovaný", () => {
    expect(recipe("Thieving", "Guard")?.requirements).toEqual([
      { type: "unsupported", sourceType: id("Neznamy") },
    ]);
  });

  it("IsOr spojí s předchozí podmínkou, na začátku seznamu s další", () => {
    const levels = (...flags: boolean[]) => {
      const source = sourceData();
      const [gem] = source.Objects.MiningRecipe;
      if (!gem) throw new Error("chybí recept");
      gem.Requirements = flags.map((isOr, index) => level("Mining", index + 1, isOr));
      const read = normalizeGameData(source, "test").recipes.get(id("Mining"))?.get(id("Gem"));
      return read?.requirements.map((entry) =>
        entry.type === "anyOf" ? entry.options.length : entry.type,
      );
    };
    expect(levels(true)).toEqual(["level"]);
    expect(levels(false, false, true, true)).toEqual(["level", 3]);
    expect(levels(true, false, false)).toEqual([2, "level"]);
  });

  it("přečte truhly, vzácné druhy, dungeony a questy", () => {
    const source = sourceData();
    const component = (name: string) => ({ Entity: id(name), Component: "Action" });
    source.Objects.Item.push({
      Id: "Chest",
      DisplayName: { Singular: "Chest", Plural: "Chests" },
      Capabilities: {
        [id("Openable")]: {
          AlwaysDrops: [{ Item: id("Junk"), Quantity: 10 }],
          DropTable: [
            { Item: id("Fish"), MinQuantity: 1, MaxQuantity: 3, Weight: 1 },
            { Item: id("RawGem"), MinQuantity: 4, MaxQuantity: 4, Weight: 3 },
          ],
        },
      },
    });
    const objects = {
      ...source.Objects,
      HuntingAnimal: [
        {
          Id: "Bird",
          DisplayName: "Bird",
          Products: [{ Item: id("Junk"), Quantity: 2, Chance: 0.5 }],
          RareSpecies: [{ Species: id("Dream"), Weight: 1 }],
          BaseRareSpeciesChance: 0.1,
        },
      ],
      HuntingAnimalSpecies: [
        {
          Id: "Dream",
          DisplayName: "Dream",
          Requirements: [level("Hunting", 5)],
          ExtraProducts: [{ Item: id("Fish"), Quantity: 2, Chance: 1 }],
        },
      ],
      Dungeon: [
        {
          Id: "Camp",
          DisplayName: "Camp",
          Darkness: 0,
          UnlockRequirements: [],
          Enemies: [{ Enemies: [{ Enemy: id("Rat"), Weight: 1 }], Count: 5 }],
          Rewards: {
            FixedItems: [],
            ItemTables: [
              {
                Chance: 0.5,
                Table: [{ Item: id("Chest"), MinQuantity: 1, MaxQuantity: 1, Weight: 1 }],
              },
            ],
          },
        },
      ],
      Quest: [
        {
          Id: "MQ1",
          DisplayName: "First",
          Requirements: [],
          Steps: [
            {
              Id: "0",
              TasksInOrder: [
                {
                  Id: "0",
                  Goals: [
                    {
                      Type: id("CombatKillEnemy"),
                      Data: {
                        Id: "0",
                        MaxProgress: 3,
                        Component: component("Combat"),
                        Enemy: id("Rat"),
                      },
                    },
                    {
                      Type: id("FarmingPlantRecipe"),
                      Data: {
                        Id: "1",
                        MaxProgress: 1,
                        Component: component("Farming"),
                        Recipe: id("Corn"),
                      },
                    },
                  ],
                  Costs: { Items: [{ Item: id("Fish"), Quantity: 2 }], Currencies: [] },
                },
              ],
            },
          ],
        },
      ],
    };
    const read = normalizeGameData({ ...source, Objects: objects }, "test");
    expect(read.origins.map(({ id: own, products }) => [own, products])).toEqual([
      [id("Dream"), [{ id: id("Fish"), quantity: 0.2 }]],
      [
        id("Chest"),
        [
          { id: id("Junk"), quantity: 10 },
          { id: id("Fish"), quantity: 0.5 },
          { id: id("RawGem"), quantity: 3 },
        ],
      ],
    ]);
    expect(read.dungeons.get(id("Camp"))).toMatchObject({
      waves: [{ count: 5 }],
      rewards: [{ id: id("Chest"), quantity: 0.5 }],
    });
    expect(read.quests.get(id("MQ1"))?.steps[0]?.tasks[0]).toEqual({
      id: "0",
      goals: [
        { id: "0", count: 3, type: "kill", enemy: id("Rat"), style: null },
        { id: "1", count: 1, type: "other", skill: id("Farming"), object: id("Corn") },
      ],
      conditions: [],
      costs: [{ id: id("Fish"), quantity: 2 }],
    });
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
            condition: null,
            unsupportedCondition: true,
          },
          {
            value: 0.2,
            condition: { type: "slayerTask", style: id("Ranged") },
            unsupportedCondition: false,
          },
        ],
      },
    });
  });

  it("přečte upgrade i s cenou", () => {
    expect(data.offers).toEqual([
      {
        id: id("BigBow"),
        type: "upgrade",
        items: [{ id: id("Bow"), quantity: 1 }],
        costs: [
          { id: id("RawGem"), quantity: 3 },
          { id: id("GoldPieces"), quantity: 50 },
        ],
        requirements: [{ type: "level", skill: id("Ranged"), level: 30 }],
      },
    ]);
  });

  it("přečte bojové efekty, jejich spouštěče a oblast", () => {
    const source = sourceData();
    const combat = { Entity: id("Combat"), Component: "Enemy" };
    const poison = {
      Type: id("DamageOverTime"),
      Data: { Effect: id("Poison"), Configuration: { StacksToAdd: null } },
    };
    const trigger = (type: string) => ({
      Character: combat,
      Modifier: {
        Effect: poison,
        Trigger: { Type: id(type), Data: type === "OnAttack" ? { Type: "OnHit" } : {} },
        AppliesTo: "Target",
      },
      Chance: 0.5,
      Condition: null,
      Scaling: null,
    });
    Object.assign(source.Objects, {
      DamageOverTimeEffect: [
        {
          Id: "Poison",
          DisplayName: "Poison",
          ProcInterval: 2000,
          ProcCount: 10,
          DamagePerProc: {
            Character: "Source",
            Formula: { Type: id("MaxHit"), Data: { Percent: 0.04 } },
          },
          MaxStacks: 4,
          DefaultStacksToAdd: 1,
          Modifiers: null,
        },
      ],
      CombatArea: [
        {
          Id: "Bog",
          DisplayName: "Bog",
          Enemies: [],
          Passives: [],
          Darkness: 0,
          Effect: {
            Modifiers: {
              Global: [],
              Component: [],
              CombatEffect: [trigger("OnAttack"), trigger("Neznamy")],
            },
          },
        },
      ],
    });
    const { areas, effects } = normalizeGameData(source, "test").combat;
    const area = areas.get(id("Bog"))?.effect;
    expect(area).toMatchObject({
      effects: [{ owner: "Enemy", to: "target", trigger: "hit", chance: 0.5, stacks: null }],
      unsupportedEffects: 1,
    });
    expect(effects.get(area?.effects[0]?.effect ?? "")).toMatchObject({
      type: "overTime",
      maxStacks: 4,
      ticks: { intervalMs: 2000, count: 10 },
      amount: { of: "source", type: "maxHit", value: 0.04 },
    });
  });

  it("přečte nepřítele, jeho útoky a pravidla stylu", () => {
    const { enemies, combat, diagnostics } = data;
    expect(enemies.get(id("Rat"))).toMatchObject({
      ratings: { power: [{ id: id("Normal"), quantity: 63 }], protection: [] },
      stances: [{ stance: id("Stab"), weight: 1 }],
      attacks: [{ attack: id("Combo"), chance: 0.2 }],
      passives: [id("Slime")],
    });
    const damage = [
      { type: "maxHit", percent: 0.75 },
      { type: "targetHitpoints", percent: 0.1 },
    ];
    expect(combat.attacks.get(id("Combo"))).toMatchObject({
      unavoidable: true,
      unsupportedEffects: 1,
      hits: [
        { damage, delayMs: 500 },
        { damage, delayMs: 500 },
      ],
    });
    // Druhý slot na prsten v datech je, ale boj ho nepoužívá.
    expect(combat.slots).toEqual([{ id: id("RingSlot1"), type: id("Ring") }]);
    expect(combat.styles.get(id("Magic"))).toMatchObject({
      evasionLevels: [
        { level: id("Defence"), ratio: 0.3 },
        { level: id("Magic"), ratio: 0.7 },
      ],
      maxHit: { type: "spell", stat: id("SpellMaxHit"), bonusStat: id("MagicDamageBonus") },
      usesSpells: true,
    });
    // Styl s neznámým vzorcem se vynechá a ohlásí.
    expect(combat.styles.has(id("Odd"))).toBe(false);
    expect(diagnostics.map(({ path }) => path)).toContain("CombatStyle/Odd");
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
    expect(data.diagnostics.slice(0, 1)).toMatchObject([
      { severity: "info", path: "ArtisanRecipe/Gem" },
    ]);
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
