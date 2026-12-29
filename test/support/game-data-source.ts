import { createHash } from "node:crypto";
import { BinaryWriter } from "./save-writer.js";

const NS = "MelvorBase";
export const id = (name: string) => `${NS}:${name}` as const;

export const level = (skill: string, value: number, isOr = false) => ({
  Type: id("Level"),
  Data: {
    Component: { Entity: id(skill), Component: "Experience" },
    Level: value,
    IsOr: isOr,
  },
});

export const item = (name: string, capabilities: object = {}) => ({
  Id: name,
  DisplayName: { Singular: name, Plural: `${name}s` },
  SellsFor: { Currency: id("GoldPieces"), Quantity: 5 },
  Capabilities: capabilities,
});

const drop = (name: string, weight: number) => ({
  Item: id(name),
  MinQuantity: 1,
  MaxQuantity: 3,
  Weight: weight,
});

/** Malá ručně psaná data ve tvaru zdrojového JSON. */
export function sourceData() {
  const recipes = (...names: string[]) => ({ Recipes: names.map((name) => ({ Id: id(name) })) });
  return {
    Namespace: NS,
    EntityConfig: {
      [id("Mining")]: recipes("Gem"),
      [id("Crafting")]: recipes("Gem"),
      [id("Fishing")]: recipes("Shore"),
      [id("Thieving")]: recipes("Guard"),
      [id("Herblore")]: recipes("Potion"),
      [id("Astrology")]: {
        Constellations: [{ Id: id("Star") }],
        MasteryGuildTasks: [{ Id: id("Nodes") }, { Id: id("Total") }],
      },
      [id("Agility")]: {},
      [id("Combat")]: { EquipmentSlots: [{ Id: id("RingSlot1") }] },
    },
    Objects: {
      Item: [
        item("RawGem"),
        item("Fish"),
        item("Junk"),
        item("Bow", {
          [id("Equipment")]: {
            Type: id("Weapon"),
            OccupiesSlots: null,
            Requirements: [level("Ranged", 20)],
            Stats: { Stats: [{ Stat: id("AttackInterval"), Value: 3000 }] },
            AmmoType: null,
            Bonuses: {
              Global: [{ StatGroup: "GlobalPercentXpGained", Value: 0.02 }],
              Component: [
                {
                  Stat: { StatsType: id("Character"), Name: "PercentMaxHit" },
                  Value: 0.1,
                  Condition: { Type: id("FightingSlayerTask"), Data: {} },
                  LocalContext: {
                    Component: { Entity: id("Combat"), Component: "Player" },
                    CombatStyle: id("Ranged"),
                    Element: null,
                  },
                },
                {
                  Stat: { StatsType: id("Character"), Name: "PercentMaxHit" },
                  Value: 0.2,
                  Condition: {
                    Type: id("FightingSlayerTask"),
                    Data: {
                      IsOr: false,
                      Component: { Entity: id("Slayer"), Component: "Tasks" },
                      PlayerStyle: id("Ranged"),
                    },
                  },
                  LocalContext: { Component: { Entity: id("Combat"), Component: "Player" } },
                },
              ],
              CombatEffect: [{}],
            },
          },
          [id("Weapon")]: { Type: id("Bow"), RequiredAmmoType: id("Arrows") },
        }),
      ] as object[],
      MiningRecipe: [
        {
          Id: "Gem",
          DisplayName: "Gem Vein",
          BaseExperience: 40,
          BaseInterval: 1500,
          BaseProductChance: 0.05,
          Product: { Item: id("RawGem"), Quantity: 1 },
          RandomProductsPerHit: [],
          Requirements: [level("Mining", 30)],
        },
      ],
      ArtisanRecipe: [
        {
          Id: "Gem",
          DisplayName: "Gem",
          BaseExperience: 10,
          BaseInterval: 2000,
          Steps: 3,
          Ingredients: { Items: [{ Item: id("RawGem"), Quantity: 2 }], Currencies: [] },
          Products: [{ Item: id("RawGem"), Quantity: 1, Chance: 2 }],
          Requirements: [level("Crafting", 30, true)],
        },
      ],
      FishingRecipe: [
        {
          Id: "Shore",
          DisplayName: "Shore",
          BaseExperience: 5,
          BaseMinInterval: 4000,
          BaseMaxInterval: 10000,
          FishChance: 0.8,
          JunkItem: id("Junk"),
          RandomProducts: [drop("Fish", 3), drop("RawGem", 1)],
          SpecialProducts: [],
          Requirements: [],
        },
      ],
      ThievingRecipe: [
        {
          Id: "Guard",
          DisplayName: "Guard",
          BaseExperience: 20,
          BaseInterval: 3000,
          Stages: 1,
          Perception: 100,
          BaseCurrencyLootChance: 0.7,
          CurrencyReward: { Currency: id("GoldPieces"), MinQuantity: 8, MaxQuantity: 44 },
          BaseCommonLootChance: 0.5,
          CommonDropTable: [drop("Junk", 1)],
          BaseRareLootChance: 0.01,
          RareDropTable: [],
          CompletionDropTable: null,
          Requirements: [{ Type: id("Neznamy"), Data: { IsOr: false } }],
        },
      ],
      ThievingLocation: [{ Id: "Town", AvailableDistractions: [id("Noise")] }],
      ThievingDistraction: [
        {
          Id: "Noise",
          DisplayName: "Noise",
          Bonuses: [
            {
              Stat: { StatsType: id("ThievingAction"), Name: "PercentInterval" },
              Value: -0.05,
              LocalContext: {
                Component: { Entity: id("Thieving"), Component: "Action" },
                Category: "Placeholder:Placeholder",
              },
              Scaling: {
                Type: id("Level"),
                Data: { Experience: { Entity: id("Strength"), Component: "Experience" } },
              },
            },
          ],
          Requirements: [
            {
              Type: id("ItemStatistic"),
              Data: { Statistic: id("BankItemFound"), Item: id("Fish"), Value: 1, IsOr: false },
            },
          ],
        },
      ],
      HerbloreRecipe: [
        {
          Id: "Potion",
          DisplayName: "Potion",
          BaseExperience: 30,
          BasePreparingInterval: 1000,
          BaseHeatingInterval: 2000,
          BaseStirringInterval: 3000,
          BaseBottlingInterval: 500,
          Steps: 0,
          Products: [],
          Requirements: [],
        },
      ],
      AstrologyConstellation: [
        {
          Id: "Star",
          DisplayName: "Star",
          BaseExperience: 4,
          BaseInterval: 3000,
          MajorNodes: [id("StarMajor1")],
          MinorNodes: [id("StarA1"), id("StarA2")],
          MinorNodeUnlockKnowledge: [12, 66],
          Requirements: [level("Astrology", 1)],
          SecondaryRequirements: [level("Mining", 8), level("Fishing", 6, true)],
        },
      ],
      MasteryGuildCategory: [{ Id: "Novice", BasePoints: 1 }],
      MasteryGuildTask: [
        {
          Id: "Nodes",
          Category: id("Novice"),
          ConditionGoal: {
            Type: id("AstrologyMinorNodeUnlockCount"),
            Data: { IsOr: false, Constellation: id("Star"), Count: 2 },
          },
        },
        {
          Id: "Total",
          Category: id("Novice"),
          ConditionGoal: {
            Type: id("ValueStatistic"),
            Data: { IsOr: false, Statistic: id("AstrologyTotalStudyActions"), Value: 9 },
          },
        },
      ],
      AgilityObstacle: [
        { Id: "Wall", Technique: id("Climbing"), Difficulty: 5, IsTrap: false, BaseInterval: 2000 },
        { Id: "Spikes", Technique: null, Difficulty: 0, IsTrap: true, BaseInterval: 1000 },
      ],
      AgilityCoursePath: [
        {
          Id: "Easy",
          DisplayName: "Easy Path",
          BaseExperience: 3,
          Obstacles: [id("Wall"), id("Wall")],
          RandomObstacleProducts: [{ Item: id("RawGem"), Quantity: 1, Chance: 0.1 }],
        },
        {
          Id: "Hard",
          DisplayName: "Hard Path",
          BaseExperience: 9,
          Obstacles: [id("Wall"), id("Spikes")],
          RandomObstacleProducts: [],
        },
      ],
      AgilityCourse: [
        {
          Id: "Climb",
          DisplayName: "Climb",
          Location: id("Park"),
          Paths: [id("Easy"), id("Hard")],
          Requirements: [],
        },
      ],
      Enemy: [
        {
          Id: "Rat",
          DisplayName: "Rat",
          Levels: [{ Key: id("Hitpoints"), Value: 5 }],
          Stats: {
            Stats: [],
            PowerRatings: [{ DamageType: id("Normal"), Value: 63 }],
            ProtectionRatings: [],
          },
          DamageType: id("Normal"),
          Element: id("Neutral"),
          Stances: [{ Stance: id("Stab"), Weight: 1 }],
          Attacks: [{ Attack: id("Combo"), Chance: 0.2 }],
          Passives: [id("Slime")],
          Requirements: [],
          Drops: {
            FixedItems: [{ Item: id("Junk"), MinQuantity: 1, MaxQuantity: 1 }],
            ItemTables: [{ Chance: 0.5, Table: [drop("Fish", 1), drop("RawGem", 3)] }],
            FixedCurrencies: [{ Currency: id("GoldPieces"), MinQuantity: 1, MaxQuantity: 9 }],
          },
        },
      ],
      ItemUpgrade: [
        {
          Id: "BigBow",
          UpgradedItem: id("Bow"),
          QuantityPerUpgrade: 1,
          Costs: {
            Items: [{ Item: id("RawGem"), Quantity: 3 }],
            Currencies: [{ Currency: id("GoldPieces"), Quantity: 50 }],
          },
          Requirements: [level("Ranged", 30)],
        },
      ],
      EquipmentSlot: [
        { Id: "RingSlot1", FitsType: id("Ring") },
        { Id: "RingSlot2", FitsType: id("Ring") },
      ],
      CombatStyle: [
        {
          Id: "Magic",
          AccuracyRatingLevels: [{ Level: id("Magic"), Ratio: 1 }],
          EvasionLevels: [
            { Level: id("Defence"), Ratio: 0.3 },
            { Level: id("Magic"), Ratio: 0.7 },
          ],
          MaxHitFormula: {
            Type: id("DamageBonus"),
            Data: {
              MaxHitStat: id("SpellMaxHit"),
              DamageBonusStat: id("MagicDamageBonus"),
              Levels: [{ Level: id("Magic"), Ratio: 1 }],
            },
          },
          AttackIntervalStat: id("AttackInterval"),
          ArmourStat: id("Armour"),
          MaxWardStat: id("MaximumWard"),
          MaxHitpointsLevel: id("Hitpoints"),
          UsesSpells: true,
        },
        { Id: "Odd", MaxHitFormula: { Type: id("Neznamy"), Data: { Levels: [] } } },
      ],
      Attack: [
        {
          Id: "Combo",
          DisplayName: "Combo",
          IsAvoidable: false,
          PreHitEffects: [],
          OnHitEffects: [{}],
          Hits: [
            {
              Count: 2,
              Interval: 500,
              Damage: [
                {
                  Character: "Attacker",
                  Formula: { Type: id("MaxHit"), Data: { Percent: 0.75 } },
                },
                {
                  Character: "Defender",
                  Formula: { Type: id("CurrentHitpoints"), Data: { Percent: 0.1 } },
                },
              ],
            },
          ],
        },
      ],
      EquipmentSetBonus: [
        {
          Id: "Set",
          DisplayName: "Set",
          Items: [id("Bow")],
          Bonuses: [{ ItemCount: 2, Modifiers: { Global: [], Component: [], CombatEffect: [] } }],
        },
      ],
    },
  };
}

export interface PckOptions {
  format?: number;
  flags?: number;
  fileFlags?: number;
  corrupt?: boolean;
}

/** Sestaví malý balík Godot s posunutým začátkem dat. */
export function writePck(files: Record<string, string>, options: PckOptions = {}): Buffer {
  const base = 112;
  const contents = Object.entries(files).map(([path, text]) => ({
    path,
    bytes: Buffer.from(text),
  }));
  const directory = new BinaryWriter().int32(contents.length);
  let offset = 0;
  for (const { path, bytes } of contents) {
    const name = Buffer.alloc(Math.ceil((path.length + 1) / 4) * 4);
    name.write(path);
    directory
      .int32(name.length)
      .bytes(name)
      .int64(BigInt(offset))
      .int64(BigInt(bytes.length))
      .bytes(createHash("md5").update(bytes).digest())
      .int32(options.fileFlags ?? 0);
    offset += bytes.length;
  }
  const data = Buffer.concat(contents.map(({ bytes }) => bytes));
  if (options.corrupt) data[data.length - 1] = 0;
  const header = new BinaryWriter()
    .bytes(Buffer.from("GDPC"))
    .int32(options.format ?? 4)
    .bytes(new Uint8Array(12))
    .int32(options.flags ?? 2)
    .int64(BigInt(base))
    .int64(BigInt(base + data.length))
    .build();
  return Buffer.concat([header, Buffer.alloc(base - header.length), data, directory.build()]);
}
