import { describe, expect, it } from "vitest";
import type {
  FightEstimate,
  FightLoadout,
  FightOption,
  GearAdvice,
  GoalPlan,
  GoalStep,
  NextStep,
} from "../src/contracts/advice.js";
import type { GameId } from "../src/contracts/common.js";
import type {
  Bonuses,
  GameData,
  Guild,
  Item,
  Modifier,
  Product,
  Recipe,
  Requirement,
} from "../src/contracts/game-data.js";
import type { GameState, SlayerTask } from "../src/contracts/game-state.js";
import { nextSteps } from "../src/engine/next-steps.js";
import { recipeId } from "../src/engine/plan-choices.js";
import { checkRequirements, combineStatuses } from "../src/engine/requirements.js";
import { skillAdvice, skillCoverage } from "../src/engine/skill-advice.js";
import { unattended } from "../src/engine/unattended.js";
import { normalizeGameData } from "../src/game-data/normalize.js";
import { decodeState } from "../src/save-reader/decode-state.js";
import { experienceForLevel } from "../src/save-reader/experience.js";
import { parseRawSave } from "../src/save-reader/parse-save.js";
import { id, sourceData } from "./support/game-data-source.js";
import { writeRawSave } from "./support/save-writer.js";

const WOOD = id("Woodcutting");
const MINING = id("Mining");
const FISHING = id("Fishing");

const skill = (name: GameId, level: number) => ({
  id: name,
  level,
  experience: experienceForLevel(level),
});
const empty = decodeState(parseRawSave(writeRawSave({ entities: {} })));
const stateWith = (changes: Partial<GameState>): GameState => ({
  ...empty,
  skills: [skill(WOOD, 50), skill(MINING, 50), skill(FISHING, 50)],
  ...changes,
});

const recipe = (kind: Recipe["kind"], name: string, changes: Partial<Recipe> = {}): Recipe => ({
  id: id(name),
  name,
  skill: { woodcutting: WOOD, mining: MINING, fishing: FISHING }[kind as "mining"] ?? MINING,
  kind,
  category: null,
  subcategory: null,
  location: null,
  baseExperience: 10,
  intervalMs: { min: 1000, max: 1000 },
  steps: null,
  ingredients: [],
  products: [],
  currencyRewards: [],
  requirements: [],
  nodeHealth: kind === "woodcutting" ? 4 : null,
  difficulty: null,
  brewing: null,
  obstacles: [],
  hunt: null,
  ...changes,
});

const modifier = (
  stat: string,
  value: number,
  entity: GameId | null = WOOD,
  changes: Partial<Modifier> = {},
): Modifier => ({
  stat: { type: entity && id("Action"), name: stat },
  value,
  target: entity && { entity, component: "Action" },
  scope: [],
  perLevelOf: null,
  condition: null,
  unsupportedCondition: false,
  ...changes,
});
const bonuses = (...modifiers: Modifier[]): Bonuses => ({
  modifiers,
  effects: [],
  unsupportedEffects: 0,
});

const base = normalizeGameData(sourceData(), "test");
function dataWith(recipes: Recipe[], changes: Partial<GameData> = {}): GameData {
  const bySkill = new Map<GameId, Map<GameId, Recipe>>();
  for (const entry of recipes) {
    const known = bySkill.get(entry.skill) ?? new Map();
    bySkill.set(entry.skill, known.set(entry.id, entry));
  }
  return { ...base, setBonuses: [], recipes: bySkill, ...changes };
}
/** Data s jedním nákupem v obchodě, který nese dané bonusy. */
const withShop = (recipes: Recipe[], ...modifiers: Modifier[]) =>
  dataWith(recipes, {
    shopPurchases: new Map([
      [id("Axe"), { id: id("Axe"), name: "Axe", bonuses: bonuses(...modifiers) }],
    ]),
  });
const BOUGHT = { shopPurchases: [{ id: id("Axe"), quantity: 1 }] };

function only(state: GameState, data: GameData, name: GameId) {
  const action = skillAdvice(state, data, name, "xpPerHour")?.actions[0];
  if (!action) throw new Error("chybí akce");
  return action;
}

describe("checkRequirements", () => {
  const status = (requirement: Requirement, state: GameState, data = base) =>
    checkRequirements([requirement], state, data)[0]?.status;

  it("vyhodnotí level", () => {
    const level = (value: number): Requirement => ({ type: "level", skill: WOOD, level: value });
    expect(status(level(50), stateWith({}))).toBe("met");
    expect(status(level(51), stateWith({}))).toBe("unmet");
    expect(status({ type: "level", skill: id("Nic"), level: 1 }, stateWith({}))).toBe("unknown");
  });

  it("vyhodnotí nákup a nasazený nástroj", () => {
    const purchase: Requirement = { type: "shopPurchase", purchase: id("Axe"), amount: 2 };
    expect(status(purchase, stateWith(BOUGHT))).toBe("unmet");
    const two = { shopPurchases: [{ id: id("Axe"), quantity: 2 }] };
    expect(status(purchase, stateWith(two))).toBe("met");

    const tool: Requirement = { type: "toolEquipped", skill: WOOD, item: id("Vial") };
    const slots = [{ slot: id("Extra"), item: id("Vial"), quantity: 1 }];
    expect(status(tool, stateWith({}))).toBe("unmet");
    expect(status(tool, stateWith({ toolbelts: [{ skill: WOOD, slots, loadouts: [] }] }))).toBe(
      "met",
    );
  });

  it("hodnost počítá z bodů a neznámý úkol nevydává za splněný", () => {
    const guild: Guild = {
      tasks: [
        { id: id("A"), points: 1, condition: null },
        { id: id("B"), points: 1, condition: { type: "level", skill: WOOD, level: 10 } },
        { id: id("C"), points: 2, condition: { type: "unsupported", sourceType: "x" } },
      ],
      ranks: [
        { id: id("Low"), name: "Low", pointShare: 0.5 },
        { id: id("High"), name: "High", pointShare: 1 },
      ],
      bonuses: [],
    };
    const data = { ...base, guilds: new Map([[WOOD, guild]]) };
    const rank = (name: string): Requirement => ({
      type: "masteryGuildRank",
      skill: WOOD,
      rank: id(name),
    });
    const done = stateWith({ completedGuildTasks: [id("A")] });
    expect(status(rank("Low"), done, data)).toBe("met");
    expect(status(rank("High"), done, data)).toBe("unknown");
    expect(status(rank("High"), stateWith({}), data)).toBe("unmet");
    expect(status(rank("Low"), done)).toBe("unknown");
  });

  it("z náhradních požadavků stačí jeden", () => {
    const level = (name: GameId, value: number): Requirement => ({
      type: "level",
      skill: name,
      level: value,
    });
    const anyOf = (wood: number, mining: number) =>
      status({ type: "anyOf", options: [level(WOOD, wood), level(MINING, mining)] }, stateWith({}));
    expect(anyOf(8, 8)).toBe("met");
    expect(anyOf(8, 60)).toBe("met");
    expect(anyOf(60, 60)).toBe("unmet");
  });

  it("úkoly guildy pozná ze statistik a uzlů astrologie", () => {
    const [nodes, total] = base.guilds.get(id("Astrology"))?.tasks ?? [];
    if (!nodes || !total) throw new Error("chybí úkoly");
    const guild: Guild = {
      tasks: [nodes, total],
      ranks: [{ id: id("Top"), name: "Top", pointShare: 1 }],
      bonuses: [],
    };
    const data = { ...base, guilds: new Map([[WOOD, guild]]) };
    const top: Requirement = { type: "masteryGuildRank", skill: WOOD, rank: id("Top") };
    const values = [{ statistic: id("AstrologyTotalStudyActions"), object: null, value: 9 }];
    const statistics = [{ skill: id("Astrology"), timeSpentMs: 0, values }];
    const astrologyNodes = [id("StarA1"), id("StarA2")];
    expect(status(top, stateWith({ statistics, astrologyNodes }), data)).toBe("met");
    expect(status(top, stateWith({ statistics }), data)).toBe("unmet");
    expect(status(top, stateWith({ astrologyNodes }), data)).toBe("unmet");
  });

  it("nepodporovaný typ je neznámý a nesplněný má přednost", () => {
    expect(status({ type: "unsupported", sourceType: "x" }, stateWith({}))).toBe("unknown");
    expect(combineStatuses(["met", "unknown", "unmet"])).toBe("unmet");
    expect(combineStatuses(["met", "unknown"])).toBe("unknown");
    expect(combineStatuses([])).toBe("met");
  });
});

describe("ostatní skilly", () => {
  const other = (kind: Recipe["kind"], name: string, changes: Partial<Recipe> = {}) =>
    recipe(kind, "Akce", { skill: id(name), ...changes });
  const THIEVING = id("Thieving");
  const guard = other("thieving", "Thieving", {
    intervalMs: { min: 3000, max: 3000 },
    steps: 1,
    difficulty: 200,
  });
  const thief = (changes: Partial<GameState> = {}) =>
    stateWith({ skills: [skill(THIEVING, 50)], ...changes });

  it("krádež se povede s šancí (100 + level) ÷ (100 + ostražitost) a nezdar omráčí", () => {
    const action = only(thief(), dataWith([guard]), THIEVING);
    expect(action.successChance).toBeCloseTo(0.5);
    // 3 s pokus a v polovině případů 2 s omráčení
    expect(action.msPerCompletion).toBeCloseTo(4000);
    expect(action.xpPerHour).toMatchObject({ confidence: "verified", result: 4500 });
  });

  it("nenápadnost zvedne šanci nejvýš na jistotu", () => {
    const stealth = modifier("FlatStealth", 500, THIEVING);
    const action = only(thief(BOUGHT), withShop([guard], stealth), THIEVING);
    expect(action.successChance).toBe(1);
    expect(action.msPerCompletion).toBe(3000);
  });

  it("ukradené peníze počítá jen z povedených pokusů", () => {
    const reward = {
      currency: id("GoldPieces"),
      minQuantity: 10,
      maxQuantity: 30,
      chance: 0.5,
    };
    const action = only(thief(), dataWith([{ ...guard, currencyRewards: [reward] }]), THIEVING);
    expect(action.gpPerHour?.result).toBeCloseTo(900 * 0.5 * 10);
  });

  it("loupež s více fázemi nespočítá, ale přizná", () => {
    const heist = { ...guard, id: id("Vault"), name: "Vault", steps: 15 };
    const advice = skillAdvice(thief(), dataWith([guard, heist]), THIEVING, "xpPerHour");
    expect(advice?.actions.map(({ name }) => name)).toEqual(["Akce"]);
    expect(advice?.withoutModel).toEqual(["Vault"]);
    expect(skillAdvice(thief(), dataWith([heist]), THIEVING, "xpPerHour")).toBeNull();
  });

  it.each(["firemaking", "astrology"] as const)("%s trvá základní interval", (kind) => {
    const name = id(kind);
    const action = only(stateWith({}), dataWith([other(kind, kind)]), name);
    expect(action.xpPerHour).toMatchObject({ confidence: "verified", result: 36_000 });
  });

  it("trať s těžkou překážkou nebo pastí ohlásí a nedoporučí", () => {
    const AGILITY = id("Agility");
    const wall = { technique: id("Climbing"), difficulty: 5, isTrap: false, intervalMs: 1000 };
    const course = other("agility", "Agility", { obstacles: [wall] });
    const advice = (climbing: number, obstacle = wall) =>
      skillAdvice(
        stateWith({ techniques: [skill(id("Climbing"), climbing)] }),
        dataWith([{ ...course, obstacles: [obstacle] }]),
        AGILITY,
        "xpPerHour",
      );
    expect(advice(5)).toMatchObject({ recommended: course.id, actions: [{ risky: false }] });
    for (const risky of [advice(4), advice(5, { ...wall, isTrap: true })]) {
      expect(risky).toMatchObject({
        recommended: null,
        actions: [{ risky: true, xpPerHour: { confidence: "estimate" } }],
      });
    }
  });

  it("pády z překážek prodlouží trať podle techniky", () => {
    const AGILITY = id("Agility");
    const wall = { technique: id("Climbing"), difficulty: 5, isTrap: false, intervalMs: 1000 };
    const time = (climbing: number, techniques = new Map()) =>
      only(
        stateWith({ techniques: [skill(id("Climbing"), climbing)] }),
        dataWith([other("agility", "Agility", { obstacles: [wall, wall] })], { techniques }),
        AGILITY,
      ).msPerCompletion;
    expect(time(6)).toBe(2000);
    // Se šancí p na překážku trvá trať (1 + p) ÷ p² sekund.
    const p = 0.95 ** 0.5;
    expect(time(5)).toBeCloseTo((1000 * (1 + p)) / p ** 2);
    const retry = bonuses(modifier("RepeatFailedObstacleChance", 1, AGILITY));
    const climbing = { id: id("Climbing"), name: "Climbing", bonuses: retry };
    expect(time(5, new Map([[climbing.id, climbing]]))).toBeCloseTo(2000 / p);
  });

  it("lektvar dělí přípravu kotlíku mezi deset lahviček", () => {
    const HERBLORE = id("Herblore");
    const brewing = { preparing: 4500, heating: 15000, stirring: 5500, bottling: 500, bottles: 10 };
    const potion = other("herblore", "Herblore", { brewing, baseExperience: 3 });
    const faster = modifier("PercentHeatingInterval", -0.2, HERBLORE);
    expect(only(stateWith({}), dataWith([potion]), HERBLORE)).toMatchObject({
      msPerCompletion: 3000,
      xpPerHour: { confidence: "estimate", result: 3600 },
    });
    const { msPerCompletion } = only(stateWith(BOUGHT), withShop([potion], faster), HERBLORE);
    expect(msPerCompletion).toBe(2700);
  });

  it("každý skill má model nebo důvod", () => {
    const { supported, unsupported } = skillCoverage(base);
    expect(supported).toContain(THIEVING);
    expect([...supported, ...unsupported.map((entry) => entry.skill)].sort()).toEqual(
      [...new Set([...base.recipes.keys(), ...base.guilds.keys()])].sort(),
    );
    expect(unsupported.every(({ reason }) => reason.length > 0)).toBe(true);
  });
});

describe("bonusy", () => {
  const oak = recipe("woodcutting", "Oak", { category: id("Trees") });
  const xp = modifier("PercentXPGained", 0.1);

  it("každý započtený bonus má zdroj", () => {
    const { xpPerHour } = only(stateWith(BOUGHT), withShop([oak], xp), WOOD);
    expect(xpPerHour.applied).toEqual([
      { source: "Axe (obchod)", stat: "PercentXPGained", value: 0.1 },
    ]);
    expect(xpPerHour.result).toBeCloseTo(9900);
    expect(xpPerHour.confidence).toBe("verified");
  });

  it("opakovaný nákup se násobí a globální bonus platí pro každý skill", () => {
    const global = modifier("GlobalPercentXpGained", 0.1, null);
    const three = stateWith({ shopPurchases: [{ id: id("Axe"), quantity: 3 }] });
    expect(only(three, withShop([oak], global), WOOD).xpPerHour.result).toBeCloseTo(11_700);
  });

  it("bonus podle úrovně se vynásobí a výsledek je odhad", () => {
    const perLevel = modifier("PercentXPGained", 0.004, WOOD, { perLevelOf: MINING });
    const { xpPerHour } = only(stateWith(BOUGHT), withShop([oak], perLevel), WOOD);
    expect(xpPerHour.applied[0]?.value).toBeCloseTo(0.2);
    expect(xpPerHour.confidence).toBe("estimate");
    const unknown = modifier("PercentXPGained", 0.004, WOOD, { perLevelOf: id("Nic") });
    const missing = only(stateWith(BOUGHT), withShop([oak], unknown), WOOD).xpPerHour;
    expect(missing).toMatchObject({ applied: [], result: 9000 });
    expect(missing.notApplied).toHaveLength(1);
  });

  it("započítá modlitbu a jídlo svého skillu", () => {
    const meal = base.items.get(id("Fish"));
    if (!meal) throw new Error("chybí jídlo");
    const hymn = {
      id: id("Hymn"),
      name: "Hymn",
      bonuses: bonuses(xp),
      type: id("Song"),
      requirements: [],
      cost: null,
      uses: [],
    };
    const data = dataWith([oak], {
      prayers: new Map([[id("Hymn"), hymn]]),
      items: new Map([...base.items, [meal.id, { ...meal, food: bonuses(xp) }]]),
    });
    const bank = [{ id: meal.id, quantity: 1, tab: 0 }];
    const result = (changes: Partial<GameState>) =>
      only(stateWith({ bank, ...changes }), data, WOOD).xpPerHour.result;
    expect(result({ prayers: [id("Hymn")] })).toBeCloseTo(9900);
    expect(result({ food: [{ entity: WOOD, item: meal.id }] })).toBeCloseTo(9900);
    expect(result({ food: [{ entity: MINING, item: meal.id }] })).toBe(9000);
    // Vybrané jídlo, které došlo, bonus nedává.
    expect(result({ food: [{ entity: WOOD, item: meal.id }], bank: [] })).toBe(9000);
  });

  it("rozptýlení platí jen ve své lokaci a po splnění požadavků", () => {
    const distraction = (requirement: Requirement) => ({
      id: id("Noise"),
      name: "Noise",
      location: id("Trees"),
      requirements: [requirement],
      bonuses: bonuses({ ...xp, scope: [{ dimension: "Category", id: id("Trees") }] }),
    });
    const found: Requirement = {
      type: "statistic",
      statistic: id("BankItemFound"),
      object: id("Fish"),
      value: 1,
    };
    const values = [{ statistic: id("BankItemFound"), object: id("Fish"), value: 1 }];
    const statistics = [{ skill: id("Bank"), timeSpentMs: 0, values }];
    const get = (requirement: Requirement, changes = {}, tree = oak) =>
      only(stateWith(changes), dataWith([tree], { distractions: [distraction(requirement)] }), WOOD)
        .xpPerHour;
    expect(get(found, { statistics }).result).toBeCloseTo(9900);
    expect(get(found)).toMatchObject({ result: 9000, notApplied: [] });
    const elsewhere = { ...oak, category: id("Bush") };
    expect(get(found, { statistics }, elsewhere).result).toBe(9000);
    const unknown: Requirement = { type: "unsupported", sourceType: "x" };
    expect(get(unknown).notApplied).toHaveLength(1);
    expect(get(unknown, {}, elsewhere).notApplied).toEqual([]);
  });

  it("oheň přizná, dokud neví, že nehoří", () => {
    const unread = (bonfireLit: boolean | null) =>
      skillAdvice(stateWith({ bonfireLit }), dataWith([oak]), WOOD, "xpPerHour")?.unreadSources;
    expect(unread(null)).toContain("oheň z Firemakingu");
    expect(unread(false)).not.toContain("oheň z Firemakingu");
  });

  it("bonus jiného skillu, receptu nebo kategorie se nepoužije", () => {
    const other = [
      modifier("PercentXPGained", 1, MINING),
      modifier("PercentXPGained", 1, WOOD, { scope: [{ dimension: "Recipe", id: id("Yew") }] }),
      modifier("PercentXPGained", 1, WOOD, { scope: [{ dimension: "Category", id: id("Bush") }] }),
    ];
    const { xpPerHour } = only(stateWith(BOUGHT), withShop([oak], ...other), WOOD);
    expect(xpPerHour).toMatchObject({ applied: [], notApplied: [], result: 9000 });
  });

  it("podmíněný a neznámý bonus ohlásí a výsledek označí za odhad", () => {
    const conditional = modifier("PercentXPGained", 0.1, WOOD, { unsupportedCondition: true });
    for (const bonus of [conditional, modifier("NeznamyStat", 0.1)]) {
      const { xpPerHour } = only(stateWith(BOUGHT), withShop([oak], bonus), WOOD);
      expect(xpPerHour).toMatchObject({
        applied: [],
        notApplied: [{ source: "Axe (obchod)" }],
        confidence: "estimate",
        result: 9000,
      });
    }
  });

  it("set se započte až od potřebného počtu kusů", () => {
    const set = (itemCount: number) =>
      dataWith([oak], {
        setBonuses: [
          {
            id: id("Set"),
            name: "Set",
            items: [id("Bow")],
            tiers: [{ itemCount, bonuses: bonuses(xp) }],
          },
        ],
      });
    const slot = { slot: id("Weapon"), quantity: 1, occupiedByOtherSlot: false };
    const state = stateWith({ equipment: [{ ...slot, item: id("Bow") }] });
    const sources = (data: GameData) =>
      only(state, data, WOOD).xpPerHour.applied.map(({ source }) => source);
    expect(sources(set(1))).toEqual(["Bow", "Set (1 ks)"]);
    expect(sources(set(2))).toEqual(["Bow"]);
  });
});

describe("rychlosti", () => {
  it("dřevo: dvojité poškození zkracuje kácení, ale poslední zásah nejde rozdělit", () => {
    const tree = recipe("woodcutting", "Oak", { nodeHealth: 3 });
    const time = (chance: number) =>
      only(stateWith(BOUGHT), withShop([tree], modifier("DoubleDamageChance", chance)), WOOD)
        .msPerCompletion;
    expect(time(0)).toBe(3000);
    expect(time(1)).toBe(2000);
    expect(time(0.5)).toBeCloseTo(2250);
  });

  it("těžba: kámen se rozbije nejpozději po úplném narušení", () => {
    const rock = (chance: number) =>
      recipe("mining", "Rock", {
        products: [
          {
            item: id("RawGem"),
            minQuantity: 1,
            maxQuantity: 1,
            chance,
            trigger: "hit",
            group: "main",
          },
        ],
      });
    const time = (chance: number) =>
      only(stateWith({}), dataWith([rock(chance)]), MINING).msPerCompletion;
    expect(time(1)).toBe(1000);
    expect(time(0.5)).toBe(1500); // Napoprvé v polovině případů, jinak napodruhé.
  });

  it("rybaření: počítá s průměrem mezi mezemi", () => {
    const shore = recipe("fishing", "Shore", { intervalMs: { min: 4000, max: 10_000 } });
    const reel = modifier("FlatMaxInterval", -1000, FISHING);
    expect(only(stateWith(BOUGHT), withShop([shore], reel), FISHING).msPerCompletion).toBe(6500);
  });

  it("GP násobí prodejní cenu, množství a šanci na dvojnásobek", () => {
    const tree = recipe("woodcutting", "Oak", {
      products: [
        {
          item: id("Fish"),
          minQuantity: 1,
          maxQuantity: 1,
          chance: 1,
          trigger: "completion",
          group: "main",
        },
      ],
    });
    const data = withShop([tree], modifier("DoublingChance", 0.5));
    // Strom trvá 4 s, předmět stojí 5 GP.
    expect(only(stateWith(BOUGHT), data, WOOD).gpPerHour).toMatchObject({
      base: 5,
      result: 6750,
      confidence: "estimate",
    });
  });
});

describe("výroba a vaření", () => {
  const CRAFT = MINING; // Na jménu skillu nezáleží, rozhoduje druh receptu.
  const bow = recipe("artisan", "Bow", {
    steps: 3,
    intervalMs: { min: 2000, max: 2000 },
    ingredients: [{ id: id("RawGem"), quantity: 2 }],
    products: [
      {
        item: id("Fish"),
        minQuantity: 4,
        maxQuantity: 4,
        chance: 1,
        trigger: "completion",
        group: "main",
      },
    ],
  });
  const bank = (quantity: number) => ({ bank: [{ id: id("RawGem"), quantity, tab: 0 }] });
  const craft = (state: Partial<GameState>, ...modifiers: Modifier[]) =>
    only(stateWith({ ...BOUGHT, ...state }), withShop([bow], ...modifiers), CRAFT);

  it("čas je počet kroků krát interval a přeskočený krok ho zkrátí", () => {
    expect(craft({}).msPerCompletion).toBe(6000);
    expect(craft({}, modifier("SkipStepChance", 1, CRAFT)).msPerCompletion).toBe(4000);
  });

  it("spočítá výdrž surovin včetně úspor", () => {
    expect(craft(bank(20)).supplies).toEqual({ missing: [], lastsForMs: 60_000 });
    const saving = modifier("PreservationChance", 0.5, CRAFT);
    expect(craft(bank(20), saving).supplies?.lastsForMs).toBe(120_000);
    expect(craft(bank(1)).supplies).toEqual({
      missing: [{ id: id("RawGem"), quantity: 1 }],
      lastsForMs: 0,
    });
    const free = modifier("PreservationChance", 1, CRAFT);
    expect(Number.isFinite(craft(bank(2), free).supplies?.lastsForMs)).toBe(true);
  });

  it("od GP odečte cenu surovin", () => {
    // 4 produkty po 5 GP bez 2 surovin po 5 GP, 600× za hodinu.
    expect(craft({}).gpPerHour?.result).toBeCloseTo(6000);
  });

  it("hlavní rada vyžaduje suroviny aspoň na 10 minut", () => {
    const data = dataWith([bow]);
    const recommended = (quantity: number) =>
      skillAdvice(stateWith(bank(quantity)), data, CRAFT, "xpPerHour")?.recommended;
    expect(recommended(199)).toBeNull();
    expect(recommended(200)).toBe(id("Bow"));
  });

  it("vaření dá XP jen za povedené jídlo", () => {
    const soup = recipe("cooking", "Soup", { difficulty: 169 });
    const action = (state: GameState, ...modifiers: Modifier[]) =>
      only(state, withShop([soup], ...modifiers), CRAFT);
    // (69 + level 50) ÷ (69 + 169)
    expect(action(stateWith({})).successChance).toBeCloseTo(0.5);
    expect(action(stateWith({})).xpPerHour.result).toBeCloseTo(18_000);
    const skilled = modifier("FlatProficiency", 500, CRAFT);
    expect(action(stateWith(BOUGHT), skilled).successChance).toBe(1);
  });

  it("bonus pro podkategorii platí jen v ní", () => {
    const scoped = modifier("PercentXPGained", 1, CRAFT, {
      scope: [{ dimension: "Subcategory", id: id("Runes") }],
    });
    const xp = (subcategory: GameId | null) =>
      only(stateWith(BOUGHT), withShop([{ ...bow, subcategory }], scoped), CRAFT).xpPerCompletion;
    expect(xp(null)).toBe(10);
    expect(xp(id("Runes"))).toBe(20);
  });

  it("bonus s neznámým rozsahem nezapočítá a ohlásí", () => {
    const scoped = modifier("PercentXPGained", 1, CRAFT, {
      scope: [{ dimension: "Neznámý", id: id("Runes") }],
    });
    const action = craft({}, scoped);
    expect(action.xpPerCompletion).toBe(10);
    expect(action.xpPerHour.confidence).toBe("estimate");
    expect(action.xpPerHour.notApplied).toHaveLength(1);
  });
});

describe("skillAdvice", () => {
  const needs = (level: number): Requirement[] => [{ type: "level", skill: WOOD, level }];
  const data = dataWith([
    recipe("woodcutting", "Slow", { baseExperience: 5 }),
    recipe("woodcutting", "Fast", { baseExperience: 20 }),
    recipe("woodcutting", "Far", { requirements: needs(90) }),
    recipe("woodcutting", "Near", { requirements: needs(60) }),
    recipe("woodcutting", "Quest", {
      requirements: [{ type: "unsupported", sourceType: "QuestStepActive" }],
    }),
  ]);

  it("seřadí dostupné podle rychlosti a zamčené podle odemknutí", () => {
    const advice = skillAdvice(stateWith({}), data, WOOD, "xpPerHour");
    expect(advice?.actions.map(({ name }) => name)).toEqual(["Fast", "Quest", "Slow"]);
    expect(advice?.actions[1]?.availability).toBe("unknown");
    expect(advice?.upcoming.map(({ name }) => name)).toEqual(["Near", "Far"]);
  });

  it("označí akci, která spotřebovává nasazený nástroj", () => {
    const log = { ...base.items.get(id("Junk")), id: id("Log") } as Item;
    const tool = {
      type: id("Extra"),
      requirements: [],
      bonuses: bonuses(),
      consumable: true,
      uses: null,
    };
    const requirements: Requirement[] = [{ type: "toolEquipped", skill: WOOD, item: log.id }];
    const star = dataWith([recipe("woodcutting", "Star", { requirements })], {
      items: new Map([[log.id, { ...log, tool }]]),
    });
    const advice = skillAdvice(stateWith({}), star, WOOD, "xpPerHour");
    expect(advice?.upcoming[0]?.consumedTool).toBe(log.id);
  });

  it("pro skill bez modelu nevrátí nic", () => {
    expect(skillAdvice(stateWith({}), data, id("Agility"), "xpPerHour")).toBeNull();
  });
});

describe("nextSteps", () => {
  const CRAFT = id("Crafting");
  const COOK = id("Cooking");
  const needs = (name: GameId, level: number): Requirement => ({
    type: "level",
    skill: name,
    level,
  });
  // Základ dá 36 000 XP za hodinu.
  const ore = recipe("mining", "Ore");
  const craft = recipe("artisan", "Bow", {
    skill: CRAFT,
    steps: 1,
    ingredients: [{ id: id("RawGem"), quantity: 1 }],
  });
  const levels = (mining: number, crafting: number, others = 50) => ({
    skills: [
      skill(MINING, mining),
      skill(CRAFT, crafting),
      skill(FISHING, others),
      skill(COOK, others),
    ],
  });
  const bank = (quantity: number) => ({ bank: [{ id: id("RawGem"), quantity, tab: 0 }] });
  const skillSteps = (steps: NextStep[]) =>
    steps.flatMap((step) => (step.kind === "skill" ? step : []));
  const suggest = (state: Partial<GameState>, recipes: Recipe[], excludedSkills: GameId[] = []) =>
    skillSteps(nextSteps(stateWith(state), dataWith(recipes), { excludedSkills }));

  it("zvýhodní skill, který jde kvůli cíli trénovat hned", () => {
    const step = (changes: Partial<GoalStep>): GoalStep => ({
      id: "a",
      dependsOn: [],
      description: "",
      note: null,
      estimatedMs: null,
      done: false,
      ready: true,
      training: { skill: MINING, level: 55 },
      fight: null,
      making: null,
      measure: null,
      activities: [],
      combat: null,
      loadout: null,
      ...changes,
    });
    const withStep = (changes: Partial<GoalStep>) => {
      const goal = { type: "level", skill: MINING, level: 55 } as const;
      const steps = [step(changes)];
      const goalPlan = { status: "planned", goal, steps, estimatedMs: 0, unknownSteps: 1 } as const;
      const state = stateWith({ ...levels(50, 10), ...bank(3600) });
      return skillSteps(nextSteps(state, dataWith([ore, craft]), { excludedSkills: [], goalPlan }));
    };
    const [first, second] = withStep({});
    expect(first).toMatchObject({ reason: "goal", targetLevel: 55, action: { skill: MINING } });
    expect(first?.reasonText).toContain("level 55");
    expect(second?.action.skill).toBe(CRAFT);
    // Na krok, který ještě čeká, se nečeká ani v návrzích.
    expect(withStep({ ready: false }).map(({ reason }) => reason)).not.toContain("goal");
    // Trénuje se tím, na co plán chystal suroviny, i když něco jiného dává víc XP.
    const slow: Recipe = { ...ore, id: id("Slow"), name: "Slow", baseExperience: 1 };
    const goal = { type: "level", skill: MINING, level: 55 } as const;
    const nameWith = (recipe: Recipe) => {
      const activities = [{ id: recipeId(MINING, recipe.id), name: recipe.name }];
      const steps = [step({ activities })];
      const goalPlan = { status: "planned", goal, steps, estimatedMs: 0, unknownSteps: 0 } as const;
      const options = { excludedSkills: [], goalPlan };
      const found = nextSteps(stateWith(levels(50, 10)), dataWith([ore, slow]), options);
      return skillSteps(found).find(({ reason }) => reason === "goal")?.action.name;
    };
    expect([nameWith(ore), nameWith(slow)]).toEqual(["Ore", "Slow"]);
  });

  it("navrhne výrobu z plánu, i když nedává nejvíc XP", () => {
    const part: Recipe = { ...craft, id: id("Part"), name: "Part", baseExperience: 1 };
    const making = {
      skill: CRAFT,
      recipe: part.id,
      name: part.name,
      item: id("Part"),
      quantity: 3,
    };
    const step = {
      description: "Vyrob 5× Part",
      estimatedMs: 9_000,
      ready: true,
      training: null,
      fight: null,
      making,
    } as unknown as GoalStep;
    const goal = { type: "item", item: id("Part"), quantity: 5 } as const;
    const steps = [step];
    const goalPlan = { status: "planned", goal, steps, estimatedMs: 0, unknownSteps: 0 } as const;
    const state = stateWith({ ...levels(50, 50), ...bank(3600) });
    const [first] = skillSteps(
      nextSteps(state, dataWith([ore, craft, part]), { excludedSkills: [], goalPlan }),
    );
    expect(first).toMatchObject({
      reason: "goal",
      targetLevel: null,
      targetItem: { id: id("Part"), quantity: 3 },
      action: { recipe: part.id },
    });
    expect(first?.reasonText).toContain("Vyrob 5× Part");
  });

  it("navrhne blízké odemknutí výrazně lepší akce", () => {
    const better = (name: string, level: number, baseExperience: number) =>
      recipe("mining", name, { baseExperience, requirements: [needs(MINING, level)] });
    const state = levels(20, 20, 20);
    const [step] = suggest(state, [ore, better("Slabá", 21, 10.5), better("Lepší", 22, 20)]);
    expect(step).toMatchObject({ reason: "unlock", targetLevel: 22 });
    expect(step?.action.name).toBe("Ore");
    expect(step?.reasonText).toContain("Lepší: o 100 % víc");
    const hours = (experienceForLevel(22) - experienceForLevel(20)) / 36_000;
    expect(step?.estimatedMs).toBeCloseTo(hours * 3_600_000);
  });

  it("nenavrhne odemknutí, ke kterému chybí víc než level nebo je daleko", () => {
    const locked = (...requirements: Requirement[]) =>
      recipe("mining", "Lepší", { baseExperience: 20, requirements });
    const state = levels(20, 20, 20);
    const quest: Requirement = { type: "unsupported", sourceType: "x" };
    expect(suggest(state, [ore, locked(needs(MINING, 21), quest)])).toEqual([]);
    expect(suggest(state, [ore, locked(needs(MINING, 90))])).toEqual([]);
  });

  it("navrhne využití surovin a zaostávající skill", () => {
    const [supplies] = suggest({ ...levels(50, 50), ...bank(3600) }, [craft]);
    expect(supplies).toMatchObject({
      reason: "supplies",
      targetLevel: null,
      estimatedMs: 3_600_000,
    });
    const [lagging] = suggest(levels(10, 50), [ore]);
    expect(lagging).toMatchObject({ reason: "lagging", targetLevel: 11 });
  });

  it("neslíbí level, na který nevystačí suroviny", () => {
    const [step] = suggest({ ...levels(90, 60, 90), ...bank(600) }, [craft]);
    expect(step?.targetLevel).toBeNull();
    expect(step?.estimatedMs).toBe(600_000);
  });

  it("vrátí nejvýše tři návrhy, při shodě podle ID, a vynechá vyřazené", () => {
    const names = ["D", "B", "C", "A"].map(id);
    const state = { skills: [...names.map((name) => skill(name, 10)), skill(MINING, 90)] };
    const recipes = names.map((name) => ({ ...ore, skill: name }));
    const skills = (excluded: GameId[]) =>
      suggest(state, recipes, excluded).map(({ action }) => action.skill);
    expect(skills([])).toEqual(["A", "B", "C"].map(id));
    expect(skills([id("A")])).toEqual(["B", "C", "D"].map(id));
  });

  it("skill na nejvyšším levelu nenavrhne", () => {
    expect(suggest({ ...levels(50, 99), ...bank(3600) }, [craft])).toEqual([]);
  });
});

describe("nextSteps se souboji", () => {
  const HOUR = 3_600_000;
  const [ATTACK, STRENGTH] = [id("Attack"), id("Strength")];
  const option = (
    name: string,
    xp: Record<string, number>,
    { foodMs = 10 * HOUR, killsPerHour = 100 } = {},
  ): FightOption => {
    const experiencePerHour = Object.entries(xp).map(([skill, value]) => ({
      skill: id(skill),
      value,
    }));
    const fight = { enemy: id(name), killsPerHour, experiencePerHour } as FightEstimate;
    const gear = { style: id("Melee"), fight, supplies: null } as unknown as GearAdvice;
    const food = { item: id("Bread"), perHour: 1, lastsForMs: foodMs };
    const stance = { name: "Stab", isChosen: true };
    return {
      enemy: id(name),
      name,
      area: null,
      gear,
      food,
      wornFood: food,
      needsFood: false,
      aidsLastMs: null,
      stance,
      setup: [],
      loadout: {} as FightLoadout,
    };
  };
  const task = (name: string, killed: number, total: number): SlayerTask => ({
    master: id("Master"),
    enemy: id(name),
    killed,
    total,
    active: true,
  });
  const goalStep = (changes: Partial<GoalStep>): GoalStep => ({
    id: "a",
    dependsOn: [],
    description: "",
    note: null,
    estimatedMs: null,
    done: false,
    ready: true,
    training: null,
    fight: null,
    making: null,
    measure: null,
    activities: [],
    combat: null,
    loadout: null,
    ...changes,
  });
  const suggest = (
    fights: FightOption[],
    state: Partial<GameState> = {},
    { steps = [], excluded = [] }: { steps?: GoalStep[]; excluded?: GameId[] } = {},
  ) => {
    const skills = [skill(ATTACK, 50), skill(STRENGTH, 50)];
    const goal = { type: "level", skill: ATTACK, level: 1 } as const;
    const goalPlan = { status: "planned", goal, steps, estimatedMs: 0, unknownSteps: 0 } as const;
    const options = { excludedSkills: excluded, goalPlan, fights };
    return nextSteps(stateWith({ skills, ...state }), dataWith([]), options).flatMap((step) =>
      step.kind === "fight" ? step : [],
    );
  };
  const weak = option("Weak", { Attack: 1000 });
  const strong = option("Strong", { Attack: 5000 });

  it("navrhne jediný souboj, při shodě ten s nejvíc XP", () => {
    const steps = suggest([weak, strong]);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({
      reason: "supplies",
      option: { name: "Strong" },
      estimatedMs: 10 * HOUR,
      targetKills: null,
    });
    expect(suggest([])).toEqual([]);
    expect(suggest([weak], {}, { excluded: [id("Combat")] })).toEqual([]);
  });

  it("slayer úkol má přednost před XP a říká, kolik zabití zbývá", () => {
    const [step] = suggest([weak, strong], { slayerTasks: [task("Weak", 20, 70)] });
    expect(step).toMatchObject({
      reason: "slayerTask",
      option: { name: "Weak" },
      targetKills: 50,
      estimatedMs: HOUR / 2,
    });
    expect(step?.reasonText).toContain("20 z 70");
    const [done] = suggest([weak, strong], { slayerTasks: [task("Weak", 70, 70)] });
    expect(done?.option.name).toBe("Strong");
  });

  it("neslíbí konec úkolu, na který nevystačí jídlo", () => {
    const hungry = option("Weak", { Attack: 1000 }, { foodMs: HOUR });
    const [step] = suggest([hungry], { slayerTasks: [task("Weak", 0, 300)] });
    expect(step).toMatchObject({ reason: "slayerTask", targetKills: null, estimatedMs: HOUR });
  });

  it("cíl vybere souboj, který potřebný skill trénuje nejrychleji", () => {
    const other = option("Other", { Attack: 4000, Strength: 9000 });
    const training = { skill: ATTACK, level: 51 };
    const steps = [goalStep({ training })];
    const [step] = suggest([other, strong], {}, { steps });
    expect(step).toMatchObject({
      reason: "goal",
      option: { name: "Strong" },
      targetLevel: 51,
      targetSkill: ATTACK,
    });
    const missing = experienceForLevel(51) - experienceForLevel(50);
    expect(step?.estimatedMs).toBeCloseTo((missing / 5000) * HOUR);
  });

  it("cíl vybere nepřítele, kterého krok potřebuje, jen ve správném stylu", () => {
    const fight = { enemy: id("Weak"), style: null, kills: 200 };
    const [step] = suggest([weak, strong], {}, { steps: [goalStep({ fight })] });
    expect(step).toMatchObject({ reason: "goal", option: { name: "Weak" }, targetKills: 200 });
    const magic = goalStep({ fight: { ...fight, style: id("Magic") } });
    expect(suggest([weak, strong], {}, { steps: [magic] })[0]?.option.name).toBe("Strong");
    const waiting = goalStep({ fight, ready: false });
    expect(suggest([weak, strong], {}, { steps: [waiting] })[0]?.option.name).toBe("Strong");
  });

  it("zaostávající skill převáží vyšší XP", () => {
    const skills = [skill(ATTACK, 60), skill(STRENGTH, 20)];
    const power = option("Power", { Strength: 2000 });
    const [step] = suggest([strong, power], { skills });
    expect(step).toMatchObject({ reason: "supplies", option: { name: "Power" } });
    const free = { ...power, food: null, wornFood: null };
    expect(suggest([free], { skills })[0]).toMatchObject({
      reason: "lagging",
      targetLevel: 21,
      targetSkill: STRENGTH,
    });
  });
});

describe("kořist", () => {
  const product = (changes: Partial<Product> = {}): Product => ({
    item: id("Fish"), // Stojí 5 GP.
    minQuantity: 1,
    maxQuantity: 1,
    chance: 1,
    trigger: "completion",
    group: "main",
    ...changes,
  });
  const gp = (entry: Recipe, ...modifiers: Modifier[]) =>
    only(stateWith(BOUGHT), withShop([entry], ...modifiers), entry.skill).gpPerHour;
  const forItem = (name: string) => ({ scope: [{ dimension: "Item", id: id(name) }] });

  it("předmět navíc za úder zvedne jen šanci téhož předmětu", () => {
    // Strom má 4 zdraví, takže 4 úderů na dokončení.
    const tree = recipe("woodcutting", "Oak", {
      products: [product({ chance: 0.1, trigger: "hit", group: "random" })],
    });
    expect(gp(tree)?.base).toBeCloseTo(2);
    expect(gp(tree, modifier("FlatOnHitItemChance", 0.1, WOOD, forItem("Fish")))?.base).toBeCloseTo(
      4,
    );
    const other = gp(tree, modifier("FlatOnHitItemChance", 0.1, WOOD, forItem("Junk")));
    expect(other?.base).toBeCloseTo(2);
    expect(other?.notApplied).toHaveLength(1);
  });

  it("množství se přidá hlavnímu produktu a bonus se zapíše jednou", () => {
    const tree = recipe("woodcutting", "Oak", { products: [product(), product()] });
    const result = gp(tree, modifier("FlatProductQuantity", 1));
    expect(result?.base).toBe(20);
    expect(result?.applied).toHaveLength(1);
  });

  it("vyšší šance na rybu ubere odpad", () => {
    const shore = recipe("fishing", "Shore", {
      products: [
        product({ chance: 0.8 }),
        product({ item: id("Junk"), chance: 0.2, group: "junk" }),
      ],
    });
    const more = modifier("FlatFishChance", 0.1, FISHING);
    const junk = modifier("JunkToGP", 2, FISHING);
    expect(gp(shore, more)?.base).toBeCloseTo(5);
    expect(gp(shore, more, junk)?.base).toBeCloseTo(0.9 * 5 + 0.1 * 10);
  });

  it("bonus na zvláštní úlovek bez zvláštního úlovku nic neznamená", () => {
    const shore = recipe("fishing", "Shore", { products: [product()] });
    const special = modifier("IncreasedSpecialProductChance", 0.2, FISHING);
    expect(gp(shore, special)).toMatchObject({ base: 5, notApplied: [] });
  });
});

describe("unattended", () => {
  const HOUR = 3_600_000;
  const [CRAFT, THIEVING, STRENGTH] = [id("Crafting"), id("Thieving"), id("Strength")];
  const ore = recipe("mining", "Ore");
  // Spotřebuje 3 600 kusů za hodinu.
  const craft = recipe("artisan", "Bow", {
    skill: CRAFT,
    steps: 1,
    ingredients: [{ id: id("RawGem"), quantity: 1 }],
  });
  const fightWith = (foodMs: number): FightOption => {
    const experiencePerHour = [{ skill: STRENGTH, value: 1000 }];
    const fight = { enemy: id("Rat"), killsPerHour: 100, experiencePerHour } as FightEstimate;
    const gear = { style: id("Melee"), fight, supplies: null } as unknown as GearAdvice;
    const food = { item: id("Bread"), perHour: 1, lastsForMs: foodMs };
    const stance = { name: "Stab", isChosen: true };
    return {
      enemy: id("Rat"),
      name: "Rat",
      area: null,
      gear,
      food,
      wornFood: food,
      needsFood: false,
      aidsLastMs: null,
      stance,
      setup: [],
      loadout: {} as FightLoadout,
    };
  };
  const plan = (
    hours: number,
    {
      gems = 0,
      state = {},
      recipes = [ore, craft],
      ...options
    }: Partial<Parameters<typeof unattended>[2]> & {
      gems?: number;
      state?: Partial<GameState>;
      recipes?: Recipe[];
    } = {},
  ) =>
    unattended(
      stateWith({
        skills: [skill(MINING, 50), skill(CRAFT, 20), skill(STRENGTH, 20), skill(THIEVING, 20)],
        bank: [{ id: id("RawGem"), quantity: gems, tab: 0 }],
        ...state,
      }),
      dataWith(recipes),
      { excludedSkills: [], ...options, durationMs: hours * HOUR },
    );
  const names = (list: ReturnType<typeof plan>["options"]) =>
    list.map((entry) => (entry.kind === "skill" ? entry.action.name : entry.option.name));

  it("doporučí jen to, na co zásoby vystačí i s rezervou", () => {
    const enough = plan(8, { gems: 3600 * 9 });
    expect(names(enough.options)).toEqual(["Bow", "Ore"]);
    expect(enough.options[1]).toMatchObject({ lastsForMs: null, reasonText: null });
    // Přesně 8 hodin je málo, s levely se výroba zrychluje.
    const tight = plan(8, { gems: 3600 * 8 });
    expect(names(tight.options)).toEqual(["Ore"]);
    expect(names(tight.tooShort)).toEqual(["Bow"]);
  });

  it("postup počítá jen do konce zásob", () => {
    const [short] = plan(8, { gems: 3600 * 2 }).tooShort;
    const [entry] = short?.progress ?? [];
    expect(entry).toMatchObject({ skill: CRAFT, fromLevel: 20 });
    expect(entry?.experience).toBeCloseTo(72_000);
    const reached = entry?.toLevel ?? 0;
    const total = experienceForLevel(20) + 72_000;
    expect(experienceForLevel(reached)).toBeLessThanOrEqual(total);
    expect(experienceForLevel(reached + 1)).toBeGreaterThan(total);
  });

  it("souboj omezí jídlem a zvýhodní slayer úkol, který zabere celou dobu", () => {
    expect(names(plan(8, { fights: [fightWith(5 * HOUR)] }).tooShort)).toContain("Rat");
    const slayerTasks: SlayerTask[] = [
      { master: id("Master"), enemy: id("Rat"), killed: 0, total: 5000, active: true },
    ];
    const [first] = plan(8, { fights: [fightWith(20 * HOUR)], state: { slayerTasks } }).options;
    expect(first).toMatchObject({ kind: "fight", kills: 800 });
    expect(first?.reasonText).toContain("5000");
    const without = plan(8, { fights: [fightWith(20 * HOUR)], excludedSkills: [id("Combat")] });
    expect(names(without.options)).not.toContain("Rat");
  });

  it("krátký krok k cíli celou noc nepřeváží, dlouhý ano", () => {
    const firstFor = (target: number) => {
      const training = { skill: MINING, level: target };
      const step = { training, fight: null, ready: true } as GoalStep;
      const goal = { type: "level", ...training } as const;
      const goalPlan: GoalPlan = {
        status: "planned",
        goal,
        steps: [step],
        estimatedMs: 0,
        unknownSteps: 0,
      };
      return names(plan(8, { gems: 3600 * 9, goalPlan }).options)[0];
    };
    expect(firstFor(51)).toBe("Bow");
    expect(firstFor(80)).toBe("Ore");
  });

  it("skill, který postavu zraňuje, bez dozoru nedoporučí a řekne proč", () => {
    const rob = recipe("artisan", "Rob", { skill: THIEVING, steps: 1 });
    const { options, unsuitable } = plan(8, { recipes: [rob, craft] });
    expect(options).toEqual([]);
    expect(unsuitable.map((entry) => entry.skill).sort()).toEqual([CRAFT, THIEVING]);
    expect(unsuitable.find((entry) => entry.skill === THIEVING)?.reason).toContain("zraní");
  });
});
