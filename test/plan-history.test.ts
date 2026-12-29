import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Goal, GoalPlan, GoalStep } from "../src/contracts/advice.js";
import type { GameState } from "../src/contracts/game-state.js";
import { filePlanHistoryStore, PlanHistory } from "../src/measurement/plan-history.js";
import { empty } from "./support/combat-data.js";
import { id } from "./support/game-data-source.js";

const GOAL: Goal = { type: "item", item: id("Bar"), quantity: 10 };
const planOf = (...needs: [name: string, target: number][]) =>
  ({
    status: "planned",
    steps: needs.map(([name, target]) => ({
      id: name,
      description: `${target}× ${name}`,
      done: false,
      measure: { source: { type: "item", item: id(name) }, value: 0, target },
    })) as unknown as GoalStep[],
  }) as unknown as GoalPlan;
const at = (minute: number, amounts: Record<string, number>): GameState => ({
  ...empty,
  savedAt: `2026-01-01T10:0${minute}:00.000Z`,
  bank: Object.entries(amounts).map(([name, quantity]) => ({ id: id(name), quantity, tab: 0 })),
});

describe("PlanHistory", () => {
  it("vytěžené uhlí zůstane splněné, i když se spotřebuje a z plánu zmizí", () => {
    const history = new PlanHistory();
    const done = () => history.done(empty.characterId, GOAL).map((step) => step.description);
    history.follow(at(0, {}), GOAL, planOf(["Coal", 30], ["Bar", 10]));
    history.record(at(1, { Coal: 29 }));
    expect(done()).toEqual([]);
    history.record(at(2, { Coal: 30 }));
    history.follow(at(3, { Bar: 1 }), GOAL, planOf(["Bar", 10]));
    expect(done()).toEqual(["30× Coal"]);
    history.record(at(4, { Bar: 10 }));
    expect(done()).toEqual(["10× Bar", "30× Coal"]);
    expect(history.done(empty.characterId, GOAL)[0]?.doneAt).toBe(at(4, {}).savedAt);
  });

  it("zmizelý krok bez splnění nezapíše, úprava plánu záznam nesmaže a jiný cíl má svůj", () => {
    const history = new PlanHistory();
    history.follow(at(0, {}), GOAL, planOf(["Coal", 5], ["Ore", 5]));
    history.record(at(1, { Coal: 5 }));
    const edited: Goal = { ...GOAL, avoid: [{ id: "enemy X", name: "X" }] };
    history.follow(at(2, {}), edited, planOf(["Bar", 10]));
    history.record(at(3, { Ore: 5 }));
    expect(history.done(empty.characterId, edited).map((step) => step.id)).toEqual(["Coal"]);
    expect(history.done(empty.characterId, { ...GOAL, quantity: 11 })).toEqual([]);
  });

  it("přežije restart a poškozený soubor přeskočí", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "plan-")), "plan-history.json");
    const store = filePlanHistoryStore(path);
    expect(await store.load()).toEqual([]);
    const history = new PlanHistory();
    history.follow(at(0, {}), GOAL, planOf(["Coal", 5]));
    const goals = [
      {
        characterId: "x",
        goal: "cíl",
        open: [],
        done: [{ id: "Coal", description: "5× Coal", doneAt: "2026-01-01T10:00:00.000Z" }],
      },
    ];
    await store.save(goals);
    expect(await store.load()).toEqual(goals);
    await writeFile(path, '{"version":1,"goals":[{"characterId":"x"}]}');
    expect(await store.load()).toEqual([]);
  });
});
