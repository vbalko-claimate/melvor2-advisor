import { describe, expect, it } from "vitest";
import type { Goal, GoalPlan, GoalStep } from "../src/contracts/advice.js";
import type { GameId } from "../src/contracts/common.js";
import type { ItemOffer, Quest, Recipe, Requirement } from "../src/contracts/game-data.js";
import type { GameState, QuestProgress } from "../src/contracts/game-state.js";
import { DUNGEON_COMPLETED } from "../src/engine/goal-graph.js";
import { planGoal } from "../src/engine/goals.js";
import { experienceForLevel } from "../src/save-reader/experience.js";
import {
  combat,
  gear,
  quantities,
  rat,
  type Setup,
  setUp,
  sword,
  weapon,
} from "./support/combat-data.js";
import { id } from "./support/game-data-source.js";

const MINING = id("Mining");
const thing = (name: string) => ({ ...gear(name, "Ring", {}), equipment: null });
const level = (skill: GameId, value: number): Requirement => ({
  type: "level",
  skill,
  level: value,
});

const mine = (name: string, item: string, changes: Partial<Recipe> = {}): Recipe => ({
  id: id(name),
  name,
  skill: MINING,
  kind: "woodcutting",
  category: null,
  subcategory: null,
  location: null,
  baseExperience: 10,
  intervalMs: { min: 1000, max: 1000 },
  steps: null,
  ingredients: [],
  products: [
    {
      item: id(item),
      minQuantity: 1,
      maxQuantity: 1,
      chance: 1,
      trigger: "completion",
      group: "main",
    },
  ],
  currencyRewards: [],
  requirements: [],
  nodeHealth: 1,
  difficulty: null,
  brewing: null,
  obstacles: [],
  hunt: null,
  ...changes,
});

const upgrade = (from: string, to: string): ItemOffer => ({
  id: id(`${from}To${to}`),
  type: "upgrade",
  items: quantities({ [to]: 1 }),
  costs: quantities({ [from]: 2 }),
  requirements: [],
});

interface World extends Omit<Setup, "items"> {
  items: string[];
  recipes?: Recipe[];
}

function plan(goal: Goal, { items, recipes = [], amounts, data, state, ...rest }: World): GoalPlan {
  const none = Object.fromEntries(items.map((name) => [name, 0]));
  const { own, known } = setUp({
    items: items.map(thing),
    amounts: { ...none, ...amounts },
    data: {
      recipes: new Map([[MINING, new Map(recipes.map((recipe) => [recipe.id, recipe]))]]),
      offers: [],
      origins: [],
      quests: new Map(),
      dungeons: new Map(),
      ...data,
    },
    state: {
      skills: [{ id: MINING, level: 30, experience: experienceForLevel(30) }],
      ...state,
    },
    ...rest,
  });
  return planGoal(own, known, goal);
}

function stepsOf(result: GoalPlan): GoalStep[] {
  if (result.status !== "planned") throw new Error(result.reason);
  const before = new Set<string>();
  for (const step of result.steps) {
    // Hlavní slib plánu: krok smí čekat jen na kroky před sebou.
    expect(step.dependsOn.filter((key) => !before.has(key))).toEqual([]);
    before.add(step.id);
  }
  return result.steps;
}
const texts = (result: GoalPlan) =>
  stepsOf(result).map(({ done, description }) => `${done ? "✓" : "–"} ${description}`);
const reasonOf = (result: GoalPlan) => (result.status === "impossible" ? result.reason : null);
const item = (name: string, quantity = 1): Goal => ({ type: "item", item: id(name), quantity });

describe("planGoal", () => {
  const ore = mine("Vein", "Ore");
  const bar = mine("Bar", "Bar", {
    ingredients: quantities({ Ore: 2 }),
    requirements: [level(MINING, 40)],
  });
  const smithy = { items: ["Ore", "Bar"], recipes: [ore, bar] };

  it("seřadí level, suroviny a výrobu za sebou", () => {
    const result = plan(item("Bar", 10), { ...smithy, amounts: { Ore: 5 } });
    expect(texts(result)).toEqual([
      "– Vytrénuj Mining na level 40",
      "– Získej 20× Ore",
      "– Vyrob 10× Bar",
    ]);
    const [training, gathering, making] = stepsOf(result);
    expect(making?.dependsOn).toEqual([training?.id, gathering?.id]);
    // Pět kusů už je v bance, chybí tedy jen patnáct.
    expect(gathering?.estimatedMs).toBeCloseTo((making?.estimatedMs ?? 0) * 1.5);
    expect(training?.note).toContain("Vein");
    expect(training?.training).toEqual({ skill: MINING, level: 40 });
    expect([training?.ready, gathering?.ready, making?.ready]).toEqual([true, true, false]);
    expect(training?.making).toBeNull();
    expect(gathering?.making).toMatchObject({ skill: MINING, item: id("Ore"), quantity: 15 });
    expect(making?.making).toMatchObject({ item: id("Bar"), quantity: 10 });
    expect(result).toMatchObject({ unknownSteps: 0 });
  });

  it("místo vypnuté činnosti najde jinou, a když žádná není, řekne to", () => {
    const slow = mine("Pit", "Ore", { intervalMs: { min: 3000, max: 3000 } });
    const world = { items: ["Ore"], recipes: [ore, slow] };
    const [first] = stepsOf(plan(item("Ore", 10), world));
    expect(first?.activities).toEqual([{ id: `recipe ${MINING} ${ore.id}`, name: "Vein" }]);
    const avoid = first?.activities ?? [];
    const [second] = stepsOf(plan({ ...item("Ore", 10), avoid }, world));
    expect(second?.making?.recipe).toBe(slow.id);
    const both = [...avoid, ...(second?.activities ?? [])];
    expect(reasonOf(plan({ ...item("Ore", 10), avoid: both }, world))).toContain("jsou vypnuté");

    const goal: Goal = { type: "level", skill: MINING, level: 40 };
    const [training] = stepsOf(plan({ ...goal, avoid }, world));
    expect(training?.note).toContain("Pit");
    const [stuck] = stepsOf(plan({ ...goal, avoid: both }, world));
    expect(stuck?.note).toContain("Ze zapnutých činností");
  });

  it("ke kroku řekne, podle čeho ve hře se měří a kde začíná", () => {
    const world = { items: ["Ore", "Net"], recipes: [ore, mine("Weave", "Net")] };
    const [many] = stepsOf(plan(item("Net", 20), { ...world, amounts: { Net: 5 } }));
    expect(many?.measure).toEqual({
      source: { type: "item", item: id("Net") },
      value: 5,
      target: 20,
    });
    const [single] = stepsOf(plan(item("Net", 1), world));
    expect(single?.measure).toMatchObject({ value: 0, target: 1 });
    const [training] = stepsOf(plan({ type: "level", skill: MINING, level: 40 }, world));
    expect(training?.measure).toMatchObject({
      source: { type: "experience", skill: MINING },
      target: experienceForLevel(40),
    });
  });

  it("vlastní přípravu zařadí před zvolený krok a po splnění ji už nevrátí", () => {
    const world = { items: ["Ore", "Net"], recipes: [ore, mine("Weave", "Net")] };
    const goal: Goal = { type: "level", skill: MINING, level: 40 };
    const foundNets = (value: number): GameState["statistics"] => [
      {
        skill: id("Bank"),
        timeSpentMs: 0,
        values: [{ statistic: id("BankItemFound"), object: id("Net"), value }],
      },
    ];
    // Hráč už 30 síťek získal a v bance jich má 5, do dvou set jich tedy chybí 195.
    const extra = { before: `level:${MINING}:40`, item: id("Net"), quantity: 200, until: 225 };
    const amounts = { Net: 5 };
    const before = plan(
      { ...goal, prepare: [extra] },
      { ...world, amounts, state: { statistics: foundNets(30) } },
    );
    expect(texts(before)).toEqual(["– Získej 200× Net", "– Vytrénuj Mining na level 40"]);
    const [nets, training] = stepsOf(before);
    expect(training?.dependsOn).toEqual([nets?.id]);
    expect(nets?.making?.quantity).toBe(195);
    // Síťky se mezitím spotřebovaly, příprava ale zůstává hotová.
    const after = plan(
      { ...goal, prepare: [extra] },
      { ...world, state: { statistics: foundNets(225) } },
    );
    expect(texts(after)).toEqual(["– Vytrénuj Mining na level 40"]);
    // Krok, který v plánu není, nahradí cíl.
    const moved = plan(
      { ...goal, prepare: [{ ...extra, before: "level:Missing:1" }] },
      { ...world, amounts, state: { statistics: foundNets(30) } },
    );
    expect(texts(moved)).toEqual(texts(before));
  });

  describe("suroviny na trénink", () => {
    // Tavení dá desetkrát víc XP než těžba, ale spotřebuje dvě rudy.
    const smelt = mine("Smelt", "Bar", {
      baseExperience: 100,
      ingredients: quantities({ Ore: 2 }),
    });
    const world = { items: ["Ore", "Bar"], recipes: [ore, smelt] };
    const goalAt = (value: number): Goal => ({ type: "level", skill: MINING, level: value });
    const runsTo = (value: number) => (experienceForLevel(value) - experienceForLevel(30)) / 100;

    it("chybějící suroviny jsou vlastní krok s rezervou a čas tréninku je neobsahuje", () => {
      const result = plan(goalAt(40), world);
      const [gathering, training] = stepsOf(result);
      const needed = Math.ceil(runsTo(40) * 2 * 1.05);
      expect(gathering?.measure?.target).toBe(needed);
      expect(training?.dependsOn).toEqual([gathering?.id]);
      expect([gathering?.ready, training?.ready]).toEqual([true, false]);
      expect(training?.estimatedMs).toBeCloseTo(runsTo(40) * 1000);
      expect(training?.note).toContain("Smelt");
      expect(training?.activities[0]?.id).toBe(`recipe ${MINING} ${smelt.id}`);
    });

    it("když zásoby stačí, nic nepřidá", () => {
      const amounts = { Ore: Math.ceil(runsTo(40) * 2) };
      expect(texts(plan(goalAt(40), { ...world, amounts }))).toEqual([
        "– Vytrénuj Mining na level 40",
      ]);
    });

    it("dva levely stejného skillu nezapočítají spotřebu dvakrát", () => {
      const tool = mine("Tool", "Tool", { requirements: [level(MINING, 35)] });
      const gem = mine("Gem", "Gem", {
        ingredients: quantities({ Tool: 1 }),
        requirements: [level(MINING, 40)],
      });
      const both = { items: [...world.items, "Tool", "Gem"], recipes: [ore, smelt, tool, gem] };
      const steps = stepsOf(plan(item("Gem"), both));
      const levels = steps
        .filter(({ training }) => training)
        .map(({ training }) => training?.level);
      expect(levels).toEqual([35, 40]);
      const gathering = steps.find(({ id: key }) => key === `item:${id("Ore")}`);
      expect(gathering?.measure?.target).toBe(Math.ceil(runsTo(40) * 2 * 1.05));
    });
  });

  it("po změně stavu odškrtne splněné kroky a ID nechá stejná", () => {
    const before = stepsOf(plan(item("Bar", 10), smithy));
    const skills = [{ id: MINING, level: 45, experience: experienceForLevel(45) }];
    const after = plan(item("Bar", 10), { ...smithy, amounts: { Ore: 20 }, state: { skills } });
    expect(texts(after)).toEqual([
      "✓ Vytrénuj Mining na level 40",
      "✓ Připrav 20× Ore",
      "– Vyrob 10× Bar",
    ]);
    expect(stepsOf(after).map((step) => step.id)).toEqual(before.map((step) => step.id));
    expect(stepsOf(after).map(({ ready }) => ready)).toEqual([false, false, true]);
    const finished = plan(item("Bar", 10), { ...smithy, amounts: { Bar: 10 } });
    expect(texts(finished)).toEqual(["✓ Připrav 10× Bar"]);
    expect(finished).toMatchObject({ estimatedMs: 0, unknownSteps: 0 });
  });

  it("kruh ukončí vysvětlením, ale najde cestu kolem něj", () => {
    const offers = [upgrade("A", "B"), upgrade("B", "A")];
    const world = { items: ["A", "B"], data: { offers } };
    expect(reasonOf(plan(item("A"), world))).toBe("Kruh, ze kterého nevede cesta: A → B → A.");
    expect(texts(plan(item("A"), { ...world, recipes: [mine("Dig", "B")] }))).toEqual([
      "– Získej 2× B",
      "– Vylepši na 1× A",
    ]);
  });

  it("věc bez zdroje dovolí jen ze zásob", () => {
    const world = { items: ["Relic", "Crown"], data: { offers: [upgrade("Relic", "Crown")] } };
    expect(reasonOf(plan(item("Crown"), { ...world, amounts: { Relic: 1 } }))).toBe(
      "Crown → Relic: appka pro to nezná žádný zdroj.",
    );
    expect(texts(plan(item("Crown"), { ...world, amounts: { Relic: 2 } }))).toEqual([
      "✓ Připrav 2× Relic",
      "– Vylepši na 1× Crown",
    ]);
  });

  it("nesmyslný cíl odmítne s důvodem", () => {
    const max: Goal = { type: "level", skill: MINING, level: 100 };
    expect(reasonOf(plan(max, smithy))).toContain("nejvyšší level je 99");
    expect(reasonOf(plan(item("Bar", 0), smithy))).toBe("Počet musí být kladné celé číslo.");
    expect(reasonOf(plan(item("Nic"), smithy))).toContain("v herních datech není");
  });

  it("splněnou možnost z „nebo“ nerozepisuje a jinak vybere snazší", () => {
    const either = (first: number, second: number) =>
      mine("Bar", "Bar", {
        requirements: [
          { type: "anyOf", options: [level(MINING, first), level(id("Hunting"), second)] },
        ],
      });
    const with_ = (recipe: Recipe) =>
      texts(plan(item("Bar"), { ...smithy, recipes: [ore, recipe] }));
    expect(with_(either(20, 90))).toEqual(["– Získej 1× Bar"]);
    expect(with_(either(35, 90))).toEqual(["– Vytrénuj Mining na level 35", "– Získej 1× Bar"]);
  });

  it("nepřítele naplánuje i s kusem, který na něj chybí", () => {
    const hammer = weapon("Hammer", "Sword", {
      stats: { AttackInterval: 2400, MeleeStrengthBonus: 200 },
    });
    const golem = rat({
      id: id("Golem"),
      name: "Golem",
      levels: quantities({ Hitpoints: 20, Attack: 1, Strength: 1, Defence: 1 }),
      stats: quantities({ AttackInterval: 3000, Armour: 60 }),
    });
    const cave = {
      id: id("Cave"),
      name: "Cave",
      category: null,
      enemies: [golem.id],
      darkness: 0,
      passives: [],
      effect: null,
      requirements: [],
    };
    const bread = { ...thing("Bread"), healing: 50 };
    const goal: Goal = { type: "enemy", enemy: golem.id };
    const world = {
      items: [],
      recipes: [mine("Forge", "Hammer", { requirements: [level(MINING, 40)] })],
      data: {
        items: new Map([sword, hammer, bread].map((item) => [item.id, item])),
        enemies: new Map([[golem.id, golem]]),
        combat: { ...combat, areas: new Map([[cave.id, cave]]) },
      },
    };
    const own = (names: string[]) => ({
      skills: ["Mining", "Attack", "Strength", "Defence", "Hitpoints"].map((name) => ({
        id: id(name),
        level: 30,
        experience: experienceForLevel(30),
      })),
      bank: names.map((name) => ({ id: id(name), quantity: 500, tab: 0 })),
    });
    const result = plan(goal, { ...world, state: own(["Sword", "Bread"]) });
    expect(texts(result)).toEqual([
      "– Vytrénuj Mining na level 40",
      "– Získej 1× Hammer",
      "– Obleč se na Golem",
      "– Poraz Golem",
    ]);
    const last = result.status === "planned" ? result.steps.at(-1) : null;
    expect(last?.note).toContain("Bread");
    // Celou výbavu má souboj i oblékání před ním, včetně kusu, který teprve vznikne.
    for (const step of result.status === "planned" ? result.steps.slice(-2) : []) {
      expect(step.loadout?.equipment.map(({ item }) => item)).toContain(id("Hammer"));
      expect(step.loadout).toMatchObject({ prayers: [], food: id("Bread") });
    }
    // S kladivem v bance už zbývá jen souboj.
    expect(texts(plan(goal, { ...world, state: own(["Sword", "Hammer", "Bread"]) }))).toEqual([
      "– Poraz Golem",
    ]);
    const without = { ...world, recipes: [], state: own(["Sword", "Bread"]) };
    expect(reasonOf(plan(goal, without))).toContain("128 hodin");

    // Slayer úkol počítá se zbývajícím počtem zabití.
    const tasked: Goal = { type: "slayerTask", enemy: golem.id };
    const withTask = (killed: number, active = true) => {
      const task = { master: id("Master"), enemy: golem.id, killed, total: 30, active };
      const state = own(["Sword", "Hammer", "Bread"]);
      return plan(tasked, { ...world, state: { ...state, slayerTasks: [task] } });
    };
    const result30 = withTask(5);
    expect(texts(result30)).toEqual(["– Dodělej slayer úkol: 25× Golem"]);
    const final = result30.status === "planned" ? result30.steps.at(-1) : null;
    expect(final?.fight).toMatchObject({ enemy: golem.id, kills: 25 });
    expect(final?.note ?? "").not.toContain("mastera");
    const idle = withTask(5, false);
    expect(idle.status === "planned" && idle.steps.at(-1)?.note).toContain("Slayer mastera");
    expect(reasonOf(withTask(30))).toContain("už je splněný");

    // Chybějící jídlo si plán nechá vyrobit, jednou na všechny souboje a s rezervou.
    const baking = { ...world, recipes: [mine("Bake", "Bread")] };
    const hungry = own(["Sword", "Hammer", "Bread"]);
    const withBread = (quantity: number) => ({
      ...hungry,
      bank: hungry.bank.map((item) => (item.id === bread.id ? { ...item, quantity } : item)),
    });
    const baked = plan(goal, { ...baking, state: withBread(1) });
    expect(texts(baked)).toEqual([expect.stringMatching(/^– .*× Bread$/), "– Poraz Golem"]);
    const [bake, win] = baked.status === "planned" ? baked.steps : [];
    expect(win?.dependsOn).toEqual([bake?.id]);
    // Po doplnění už se další nevyrábí.
    const enough = withBread(bake?.making?.quantity ?? 0);
    expect(texts(plan(goal, { ...baking, state: enough }))).toEqual(["– Poraz Golem"]);
    const task = { master: id("Master"), enemy: golem.id, killed: 0, total: 300, active: true };
    const long = plan(tasked, { ...baking, state: { ...withBread(1), slayerTasks: [task] } });
    const [batch] = long.status === "planned" ? long.steps : [];
    expect(batch?.making?.quantity).toBeGreaterThan(bake?.making?.quantity ?? 0);
    expect(reasonOf(plan(tasked, world))).toContain("teď nemáš");
  });

  it("zamčenou akci naplánuje od levelu až po surovinu", () => {
    const goal: Goal = { type: "action", skill: MINING, recipe: bar.id };
    const world = { items: ["Ore", "Bar"], recipes: [ore, bar] };
    expect(texts(plan(goal, world))).toEqual([
      "– Vytrénuj Mining na level 40",
      "– Získej 2× Ore",
      "– Mining: Bar",
    ]);
    const unknown: Goal = { type: "action", skill: MINING, recipe: id("Nic") };
    expect(reasonOf(plan(unknown, world))).toContain("herních datech není");
  });

  it("dungeon odemkne přes zabití a po dokončení je hotový", () => {
    const camp = {
      id: id("Camp"),
      name: "Camp",
      darkness: 0,
      requirements: [
        {
          type: "statistic" as const,
          statistic: id("CombatEnemyKilled"),
          object: id("Rat"),
          value: 5,
        },
      ],
      waves: [{ enemies: [{ enemy: id("Rat"), weight: 1 }], count: 3 }],
      rewards: [],
    };
    const dungeons = new Map([[camp.id, camp]]);
    const sewer = {
      id: id("Sewer"),
      name: "Sewer",
      category: null,
      enemies: [id("Rat")],
      darkness: 0,
      passives: [],
      effect: null,
      requirements: [],
    };
    const areas = new Map([[sewer.id, sewer]]);
    const world = { items: [], data: { dungeons, combat: { ...combat, areas } } };
    const goal: Goal = { type: "dungeon", dungeon: camp.id };
    const result = plan(goal, world);
    expect(texts(result)).toEqual(["– Poraz 5× Rat", "– Dokonči dungeon Camp"]);
    // Souboj nese krok i beze zbraně, návrhy z něj berou jen zvládnutelné.
    const fightsOf = (made: ReturnType<typeof plan>) =>
      made.status === "planned" ? made.steps.map(({ fight }) => fight) : [];
    expect(fightsOf(result)).toEqual([{ enemy: id("Rat"), style: null, kills: 5 }, null]);
    const armed = {
      ...world,
      data: { ...world.data, items: new Map([[sword.id, sword]]) },
      state: { bank: [{ id: sword.id, quantity: 1, tab: 0 }] },
    };
    expect(fightsOf(plan(goal, armed))).toEqual([
      { enemy: id("Rat"), style: null, kills: 5 },
      null,
    ]);
    // Kdyby krysa žila jen v tomhle dungeonu, nešlo by ji zabít dřív.
    expect(reasonOf(plan(goal, { items: [], data: { dungeons } }))).toContain("Kruh");
    const values = [{ statistic: DUNGEON_COMPLETED, object: camp.id, value: 1 }];
    const statistics: GameState["statistics"] = [{ skill: id("Combat"), timeSpentMs: 0, values }];
    expect(texts(plan(goal, { ...world, state: { statistics } }))).toEqual([
      "✓ Dokonči dungeon Camp",
    ]);
  });

  describe("quest", () => {
    const quest = (name: string, changes: Partial<Quest>): Quest => ({
      id: id(name),
      name,
      requirements: [],
      steps: [],
      ...changes,
    });
    const task = { goals: [], conditions: [], costs: [] };
    const first = quest("First", {
      steps: [
        {
          id: "0",
          tasks: [
            {
              ...task,
              id: "0",
              goals: [{ id: "0", type: "item", skill: MINING, item: id("Ore"), count: 4 }],
            },
            { ...task, id: "1", costs: quantities({ Ore: 6 }) },
          ],
        },
      ],
    });
    const second = quest("Second", {
      requirements: [{ type: "questComplete", quest: first.id }],
      steps: [{ id: "0", tasks: [{ ...task, id: "0" }] }],
    });
    const quests = new Map([first, second].map((entry) => [entry.id, entry]));
    const progress = (
      name: string,
      status: QuestProgress["status"],
      done: boolean[],
      gained = 0,
    ): QuestProgress => ({
      quest: id(name),
      status,
      steps: [
        {
          id: "0",
          done: done.every(Boolean),
          tasks: done.map((finished, index) => ({
            id: String(index),
            done: finished,
            goals:
              name === "First" && index === 0
                ? [{ id: "0", progress: gained, done: gained >= 4 }]
                : [],
          })),
        },
      ],
    });
    const goal: Goal = { type: "quest", quest: second.id };
    const world = { items: ["Ore"], recipes: [ore], data: { quests } };

    it("naváže úkoly a předchozí quest a nevyrábí věci podruhé", () => {
      const state = {
        quests: [
          progress("First", "active", [false, false], 1),
          progress("Second", "waiting", [false]),
        ],
      };
      const result = plan(goal, { ...world, state });
      expect(texts(result)).toEqual([
        "– Quest First (1/1): získej 4× Ore",
        // Tři kusy ještě přibydou plněním cíle, zvlášť se tedy shánějí jen další tři.
        "– Získej 3× Ore",
        "– Quest First (1/1): odevzdej 6× Ore",
        "– Dokonči quest First",
        "– Quest Second (1/1): pokračuj v rozhovoru",
        "– Dokonči quest Second",
      ]);
    });

    it("hotové úkoly odškrtne", () => {
      const state = {
        quests: [
          progress("First", "active", [true, false], 4),
          progress("Second", "waiting", [false]),
        ],
      };
      const result = plan(goal, { ...world, state, amounts: { Ore: 6 } });
      expect(texts(result).slice(0, 3)).toEqual([
        "✓ Připrav 6× Ore",
        "– Quest First (1/1): odevzdej 6× Ore",
        "– Dokonči quest First",
      ]);
    });

    it("quest, který v savu chybí, neplánuje", () => {
      const missing = { quests: [progress("First", "active", [false, false])] };
      expect(reasonOf(plan(goal, { ...world, state: missing }))).toContain("zatím nenabízí");
      expect(reasonOf(plan(goal, world))).toContain("nepodařilo přečíst");
    });
  });
});
