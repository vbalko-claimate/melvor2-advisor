import { describe, expect, it } from "vitest";
import type { GoalStep } from "../src/contracts/advice.js";
import { layoutPlan } from "../src/web/plan-graph.js";
import { isSameGoal, reasonFor, stepStates } from "../src/web/plan-state.js";
import { id as gameId } from "./support/game-data-source.js";

const step = (id: string, dependsOn: string[] = [], done = false): GoalStep => ({
  id,
  dependsOn,
  description: id,
  note: null,
  estimatedMs: 0,
  done,
  ready: false,
  training: null,
  fight: null,
  making: null,
  measure: null,
  activities: [],
  combat: null,
  loadout: null,
});

describe("layoutPlan", () => {
  it("dá každý krok až za vše, na čem závisí", () => {
    const graph = layoutPlan([step("a"), step("b"), step("c", ["a"]), step("cíl", ["b", "c"])]);
    const columns = graph.steps.map(({ step: { id }, column }) => [id, column]);
    expect(columns).toEqual([
      ["a", 0],
      ["b", 1],
      ["c", 1],
      ["cíl", 2],
    ]);
    expect(graph.edges.map(({ from, to }) => `${from.step.id}>${to.step.id}`)).toEqual([
      "a>c",
      "b>cíl",
      "c>cíl",
    ]);
    expect(graph).toMatchObject({ columns: 3, rows: 2 });
  });

  it("čára přes víc sloupců má vlastní místo a nevede přes cizí krok", () => {
    const graph = layoutPlan([
      step("a"),
      step("b", ["a"]),
      step("c", ["b"]),
      step("cíl", ["c", "a"]),
    ]);
    const long = graph.edges.find(({ through }) => through.length > 0);
    expect(long).toMatchObject({ from: { step: { id: "a" } }, to: { step: { id: "cíl" } } });
    expect(long?.through.map(({ column }) => column)).toEqual([1, 2]);
    const cards = graph.steps.map(({ column, row }) => `${column} ${row}`);
    for (const { column, row } of long?.through ?? []) {
      expect(cards).not.toContain(`${column} ${row}`);
    }
  });

  it("hotové kroky vynechá i s jejich čarami", () => {
    const graph = layoutPlan([step("hotovo", [], true), step("cíl", ["hotovo"])]);
    expect(graph.steps).toMatchObject([{ step: { id: "cíl" }, column: 0, row: 0 }]);
    expect(graph.edges).toEqual([]);
    expect(layoutPlan([])).toMatchObject({ columns: 0, rows: 0 });
  });

  it("dva kroky nikdy nestojí na stejném místě a sousedí s těmi, ke kterým vedou", () => {
    const graph = layoutPlan([
      step("a"),
      step("b"),
      step("c"),
      step("x", ["b"]),
      step("y", ["a", "c"]),
      step("cíl", ["x", "y"]),
    ]);
    const places = graph.steps.map(({ column, row }) => `${column} ${row}`);
    expect(new Set(places).size).toBe(places.length);
    const rows = Object.fromEntries(graph.steps.map(({ step: { id }, row }) => [id, row]));
    expect(rows).toMatchObject({ x: 0, y: 1, b: 0 });
  });
});

describe("reasonFor", () => {
  const all = [
    step("amulet"),
    step("vylepšení", ["amulet"]),
    step("výbava", ["vylepšení"]),
    step("souboj", ["výbava"]),
    step("cíl", ["souboj"]),
  ];
  const reasonOf = (id: string) => reasonFor(all, all.find((entry) => entry.id === id) ?? step(id));

  it("řekne, na co krok je, a u dlouhé cesty vynechá prostředek", () => {
    expect(reasonOf("amulet")).toEqual(["vylepšení", "výbava", "cíl"]);
    expect(reasonOf("výbava")).toEqual(["souboj", "cíl"]);
    expect(reasonOf("souboj")).toEqual(["cíl"]);
    expect(reasonOf("cíl")).toEqual([]);
  });
});

describe("stepStates", () => {
  const CRAFTING = gameId("Crafting");
  const making = (skill: string, recipe: string) => ({
    skill: gameId(skill),
    recipe: gameId(recipe),
    name: recipe,
    item: gameId(recipe),
    quantity: 1,
  });
  const ready = (id: string, changes: Partial<GoalStep> = {}): GoalStep => ({
    ...step(id),
    ready: true,
    ...changes,
  });
  const steps = [
    ready("level", { training: { skill: CRAFTING, level: 45 } }),
    ready("leather", { making: making("Crafting", "Leather") }),
    ready("bow", { making: making("Thieving", "BanditFletcher") }),
    ready("buy"),
    step("later"),
  ];
  const active = (recipe: string) => ({
    entity: CRAFTING,
    recipe: gameId(recipe),
    name: recipe,
  });
  const states = (recipe: string | null, skills: ReturnType<typeof gameId>[] | null = [CRAFTING]) =>
    Object.fromEntries(
      stepStates(steps, recipe === null ? null : (active(recipe) as never), skills),
    );

  it("rozliší, co běží, co půjde samo a co čeká na hráče", () => {
    expect(states(null)).toEqual({
      level: "automatic",
      leather: "automatic",
      bow: "yours",
      buy: "yours",
      later: "later",
    });
    expect(states("Leather")).toMatchObject({ level: "automatic", leather: "running" });
    expect(states("Rope")).toMatchObject({ level: "running", leather: "automatic" });
    expect(states(null, null)).toMatchObject({ level: "ready", buy: "ready", later: "later" });
    // Trénink běží ze zásob, i když se na jeho konec suroviny teprve chystají.
    const waiting = step("wait");
    const crafting = { ...waiting, training: { skill: CRAFTING, level: 45 } };
    expect(stepStates([crafting], active("Rope") as never, [CRAFTING]).get("wait")).toBe("running");
  });

  it("souboj půjde sám, jen když na něj má postava všechno na sobě", () => {
    const COMBAT = gameId("Combat");
    const training = { skill: gameId("Magic"), level: 49 };
    const magic = (setup: string[]) =>
      ready("magic", { training, combat: { name: "Caterpillar", setup, needsFood: false } });
    const stateOf = (step: GoalStep, able = [COMBAT], name: string | null = null) =>
      stepStates([step], name === null ? null : { entity: COMBAT, name, recipe: null }, able).get(
        "magic",
      );
    expect(stateOf(magic([]))).toBe("automatic");
    expect(stateOf(magic(["vezmi si hůl"]))).toBe("setup");
    expect(stateOf(magic(["vezmi si hůl"]), [CRAFTING])).toBe("yours");
    expect(stateOf(magic([]), [CRAFTING])).toBe("yours");
    expect(stateOf(ready("magic", { training }))).toBe("yours");
    expect(stateOf(magic([]), [COMBAT], "Caterpillar")).toBe("running");
    expect(stateOf(magic([]), [COMBAT], "Bee")).toBe("automatic");
  });

  it("pozná stejný cíl i s jiným pořadím polí", () => {
    const goal = { type: "level", skill: CRAFTING, level: 45 } as const;
    expect(isSameGoal(goal, { level: 45, skill: CRAFTING, type: "level" })).toBe(true);
    expect(isSameGoal(goal, { ...goal, level: 46 })).toBe(false);
    expect(isSameGoal(goal, null)).toBe(false);
  });
});
