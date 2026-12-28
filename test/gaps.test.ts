import { describe, expect, it } from "vitest";
import type { Gap } from "../src/contracts/advice.js";
import type { GameId } from "../src/contracts/common.js";
import type {
  AstrologyNode,
  GameData,
  Item,
  Recipe,
  Requirement,
} from "../src/contracts/game-data.js";
import type { GameState } from "../src/contracts/game-state.js";
import { findChores } from "../src/engine/chores.js";
import { findGaps } from "../src/engine/gaps.js";
import { nextSteps } from "../src/engine/next-steps.js";
import { unattended } from "../src/engine/unattended.js";
import { experienceForLevel } from "../src/save-reader/experience.js";
import { gear, setUp } from "./support/combat-data.js";
import { id } from "./support/game-data-source.js";

const [MINING, CRAFTING, SMITHING] = [id("Mining"), id("Crafting"), id("Smithing")];
const level = (skill: GameId, value: number): Requirement => ({
  type: "level",
  skill,
  level: value,
});

const recipe = (skill: GameId, name: string, changes: Partial<Recipe> = {}): Recipe => ({
  id: id(name),
  name,
  skill,
  kind: "artisan",
  category: null,
  subcategory: null,
  location: null,
  baseExperience: 10,
  intervalMs: { min: 1000, max: 1000 },
  brewing: null,
  steps: 1,
  ingredients: [],
  products: [
    {
      item: id(name),
      minQuantity: 1,
      maxQuantity: 1,
      chance: 1,
      trigger: "completion",
      group: "main",
    },
  ],
  currencyRewards: [],
  requirements: [],
  nodeHealth: null,
  difficulty: null,
  obstacles: [],
  hunt: null,
  ...changes,
});

function world({
  recipes = [],
  levels = {},
  state = {},
  data = {},
  items = [],
}: {
  recipes?: Recipe[];
  levels?: Record<string, number>;
  state?: Partial<GameState>;
  data?: Partial<GameData>;
  items?: Item[];
}) {
  const { own, known } = setUp({ items: [] });
  const bySkill = new Map<GameId, Map<GameId, Recipe>>();
  for (const entry of recipes) {
    const group = bySkill.get(entry.skill) ?? new Map<GameId, Recipe>();
    bySkill.set(entry.skill, group.set(entry.id, entry));
  }
  const skills = Object.entries({ Mining: 40, Crafting: 40, Smithing: 40, ...levels }).map(
    ([name, value]) => ({ id: id(name), level: value, experience: experienceForLevel(value) }),
  );
  return {
    state: { ...own, skills, bank: [], equipment: [], ...state } as GameState,
    data: {
      ...known,
      recipes: bySkill,
      items: new Map(items.map((item) => [item.id, item])),
      ...data,
    } as GameData,
  };
}

const levelsOf = (gaps: Gap[]) =>
  gaps.flatMap(({ need }) =>
    need.type === "level" ? `${need.skill.slice(11)} ${need.level}` : [],
  );

describe("findGaps: uzly astrologie", () => {
  const node = (name: string, requirements: Requirement[] = []): [GameId, AstrologyNode] => [
    id(name),
    {
      id: id(name),
      name,
      bonuses: { modifiers: [], effects: [], unsupportedEffects: 0 },
      requirements,
    },
  ];
  const sky = (knowledge: number, unlocked: string[], levels = {}) => {
    const nodes = [node("IrA1"), node("IrA2"), node("IrA3", [level(SMITHING, 50)])];
    const { state, data } = world({
      levels,
      state: {
        astrologyNodes: unlocked.map(id),
        constellations: [{ id: id("Ir"), knowledge }],
      },
      data: {
        astrologyNodes: new Map(nodes),
        constellations: new Map([
          [
            id("Ir"),
            {
              id: id("Ir"),
              name: "Ir",
              unlockKnowledge: [10, 20, 30],
              minorNodes: nodes.map(([key]) => key),
            },
          ],
        ]),
      },
    });
    return { state, data };
  };
  const gapsIn = (...args: Parameters<typeof sky>) => {
    const { state, data } = sky(...args);
    return findGaps(state, data);
  };
  const choresIn = (excludedSkills: GameId[], ...args: Parameters<typeof sky>) => {
    const { state, data } = sky(...args);
    return findChores(state, data, { excludedSkills, now: 0 });
  };

  it("najde level, na kterém stojí volný bod", () => {
    const [gap] = gapsIn(30, ["IrA1", "IrA2"]);
    expect(gap).toMatchObject({ need: level(SMITHING, 50), strength: 1 });
    expect(gap?.reasonText).toContain("Uzel A3 souhvězdí Ir");
    expect(gap?.reasonText).toContain("Bod na něj už máš");
  });

  it("na další bod upozorní předem, ale slaběji", () => {
    const [gap] = gapsIn(20, ["IrA1", "IrA2"]);
    expect(gap?.strength).toBeLessThan(1);
    expect(gap?.reasonText).toContain("Další bod");
  });

  it("mlčí, dokud jde bod dát jinam, level stačí nebo hráč souhvězdí nezačal", () => {
    expect(gapsIn(10, [])).toEqual([]);
    expect(gapsIn(30, ["IrA1", "IrA2"], { Smithing: 50 })).toEqual([]);
    expect(gapsIn(0, [])).toEqual([]);
  });

  it("volný bod ohlásí hned i s uzly, které jde odemknout", () => {
    expect(choresIn([], 10, [])).toMatchObject([
      { text: "Odemkni 1 uzel v souhvězdí Ir", detail: "Vybrat můžeš z A1, A2." },
    ]);
    // Bodů je víc než dostupných uzlů, zbytek čeká na level.
    expect(choresIn([], 30, ["IrA1"])).toMatchObject([
      { text: "Odemkni 1 uzel v souhvězdí Ir", detail: "A2." },
    ]);
    expect(choresIn([], 10, ["IrA1"])).toEqual([]);
    expect(choresIn([id("Astrology")], 10, [])).toEqual([]);
  });
});

describe("findGaps: ostatní", () => {
  it("lepší akci zamčenou levelem z jiného skillu najde, vlastní level ne", () => {
    const basic = recipe(CRAFTING, "Basic");
    const locked = (...requirements: Requirement[]) =>
      recipe(CRAFTING, "Better", { baseExperience: 20, requirements });
    const gapsWith = (...requirements: Requirement[]) => {
      const { state, data } = world({ recipes: [basic, locked(...requirements)] });
      return levelsOf(findGaps(state, data));
    };
    expect(gapsWith(level(SMITHING, 50))).toEqual(["Smithing 50"]);
    expect(gapsWith(level(CRAFTING, 50))).toEqual([]);
    expect(gapsWith(level(SMITHING, 50), level(CRAFTING, 50))).toEqual([]);
  });

  it("z vlastněného vybavení vybere jen to, co je lepší než nasazené", () => {
    const ring = (name: string, needed: number) => {
      const item = gear(name, "Ring", {});
      if (!item.equipment) throw new Error("Chybí vybavení.");
      const requirements = [level(id("Attack"), needed)];
      return { ...item, equipment: { ...item.equipment, requirements } };
    };
    const items = [ring("Good", 50), ring("Better", 60)];
    const bank = items.map((item) => ({ id: item.id, quantity: 1, tab: 0 }));
    const { state, data } = world({ items, levels: { Attack: 45 }, state: { bank } });
    const gaps = findGaps(state, data);
    // Stačí nejbližší level, další přijde na řadu po něm.
    expect(levelsOf(gaps)).toEqual(["Attack 50"]);
    expect(findGaps(state, data, [id("Combat")])).toEqual([]);
  });

  describe("suroviny", () => {
    const ore = recipe(MINING, "Ore");
    const bar = recipe(SMITHING, "Bar", { ingredients: [{ id: id("Ore"), quantity: 1 }] });
    const gapsWith = (recipes: Recipe[], owned = 0) => {
      const bank = [{ id: id("Ore"), quantity: owned, tab: 0 }];
      const { state, data } = world({ recipes, state: { bank } });
      return findGaps(state, data);
    };

    it("spočítá, kolik chybí na hodinu výroby a kde to vzít", () => {
      const [gap] = gapsWith([ore, bar], 300);
      expect(gap?.need).toMatchObject({
        type: "item",
        item: id("Ore"),
        quantity: 3300,
        source: { skill: MINING, recipe: ore.id },
      });
      expect(gapsWith([ore, bar], 3600)).toEqual([]);
    });

    it("nedoporučí shánění, které trvá mnohem déle než výroba, ani co získat nejde", () => {
      const slow = recipe(MINING, "Ore", { intervalMs: { min: 9000, max: 9000 } });
      expect(gapsWith([slow, bar])).toEqual([]);
      expect(gapsWith([bar])).toEqual([]);
    });
  });
});

describe("priorita toho, co chybí jinde", () => {
  const gap: Gap = {
    need: { type: "level", skill: SMITHING, level: 41 },
    reasonText: "Uzel potřebuje Smithing na levelu 41.",
    strength: 1,
  };
  const { state, data } = world({
    recipes: [
      recipe(MINING, "Ore"),
      recipe(MINING, "Clay", { baseExperience: 5 }),
      recipe(SMITHING, "Bar"),
    ],
    levels: { Mining: 38 },
  });

  it("předběhne zaostávající skill v návrzích Teď", () => {
    const first = (gaps: Gap[]) => nextSteps(state, data, { excludedSkills: [], gaps })[0];
    expect(first([])).toMatchObject({ reason: "lagging", action: { skill: MINING } });
    expect(first([gap])).toMatchObject({
      reason: "gap",
      reasonText: gap.reasonText,
      targetLevel: 41,
      action: { skill: SMITHING },
    });
  });

  it("kvůli předmětu navrhne i akci, která nedává nejvíc XP", () => {
    const need = {
      type: "item",
      item: id("Clay"),
      quantity: 60,
      source: { skill: MINING, recipe: id("Clay") },
      estimatedMs: 60_000,
    } as const;
    const gaps = [{ ...gap, need }];
    const [step] = nextSteps(state, data, { excludedSkills: [], gaps });
    expect(step).toMatchObject({
      action: { recipe: id("Clay") },
      targetItem: { id: id("Clay"), quantity: 60 },
      estimatedMs: 60_000,
    });
  });

  it("projeví se i bez dozoru", () => {
    const options = { excludedSkills: [], durationMs: 8 * 3_600_000 };
    const first = (gaps: Gap[]) => unattended(state, data, { ...options, gaps }).options[0];
    expect(first([])).toMatchObject({ action: { skill: MINING } });
    expect(first([gap])).toMatchObject({ action: { skill: SMITHING }, reasonText: gap.reasonText });
  });
});
