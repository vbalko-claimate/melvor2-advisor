import { describe, expect, it, vi } from "vitest";
import type { Goal, GoalPlan, GoalStep } from "../src/contracts/advice.js";
import type { GameData } from "../src/contracts/game-data.js";
import type { GameState } from "../src/contracts/game-state.js";
import { AbandonedError } from "../src/server/combat-service.js";
import { PlanCache } from "../src/server/plan-cache.js";
import { empty, worn } from "./support/combat-data.js";
import { id } from "./support/game-data-source.js";

const DATA = { sourceFingerprint: "a" } as GameData;
const GOAL: Goal = { type: "item", item: id("Net"), quantity: 100 };
const START = Date.parse("2026-01-01T10:00:00Z");
const step: GoalStep = {
  id: "krok",
  dependsOn: [],
  description: "krok",
  note: null,
  estimatedMs: 1000,
  done: false,
  ready: true,
  training: null,
  fight: null,
  making: { skill: id("Hunting"), recipe: id("Weave"), name: "Net", item: id("Net"), quantity: 80 },
  measure: { source: { type: "item", item: id("Net") }, value: 20, target: 100 },
  activities: [],
  combat: null,
  loadout: null,
};
const PLAN: GoalPlan = {
  status: "planned",
  goal: GOAL,
  steps: [step],
  estimatedMs: 1000,
  unknownSteps: 0,
};
/** Stav, ve kterém má postava daný počet sítí. */
const at = (minutes: number, nets: number, change: Partial<GameState> = {}): GameState => ({
  ...empty,
  savedAt: new Date(START + minutes * 60_000).toISOString(),
  bank: [{ id: id("Net"), quantity: nets, tab: 0 }],
  ...change,
});

describe("PlanCache", () => {
  it("s dalším savem jen posune počty a čas", async () => {
    const cache = new PlanCache();
    const compute = vi.fn(async () => PLAN);
    const ask = (state: GameState) => cache.plan(state, DATA, GOAL, compute);
    await ask(at(0, 20));
    expect(await ask(at(1, 60))).toMatchObject({
      estimatedMs: 500,
      steps: [{ estimatedMs: 500, making: { quantity: 40 }, measure: { value: 60, target: 100 } }],
    });
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it("znovu hledá po splnění kroku, změně vybavení a po deseti minutách", async () => {
    const changes = [at(1, 100), at(1, 20, { equipment: [worn("Head", "Hat")] }), at(10, 20)];
    for (const state of changes) {
      const cache = new PlanCache();
      const compute = vi.fn(async () => PLAN);
      await cache.plan(at(0, 20), DATA, GOAL, compute);
      await cache.plan(state, DATA, GOAL, compute);
      expect(compute).toHaveBeenCalledTimes(2);
    }
  });

  it("obnovená stránka počká na rozběhnutý výpočet a zrušený začne znovu", async () => {
    const cache = new PlanCache();
    let finish: (plan: GoalPlan) => void = () => {};
    const compute = vi.fn(() => new Promise<GoalPlan>((resolve) => (finish = resolve)));
    const first = cache.plan(at(0, 20), DATA, GOAL, compute);
    const second = cache.plan(at(0, 20), DATA, GOAL, compute);
    finish(PLAN);
    expect(await second).toEqual(await first);
    expect(compute).toHaveBeenCalledTimes(1);

    const other: Goal = { ...GOAL, quantity: 5 };
    const abandoned = cache.plan(at(0, 20), DATA, other, () =>
      Promise.reject(new AbandonedError()),
    );
    const waiting = cache.plan(at(0, 20), DATA, other, async () => PLAN);
    await expect(abandoned).rejects.toBeInstanceOf(AbandonedError);
    expect(await waiting).toBe(PLAN);
  });
});
