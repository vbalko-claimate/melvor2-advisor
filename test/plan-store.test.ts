import { describe, expect, it } from "vitest";
import type { GoalPlan } from "../src/contracts/advice.js";
import type { ApiResult } from "../src/web/api.js";
import { PlanStore } from "../src/web/plan-store.js";
import { id } from "./support/game-data-source.js";

const planFor = (reason: string): GoalPlan => ({
  status: "impossible",
  goal: { type: "enemy", enemy: id("Rat") },
  reason,
});

/** Výpočty čekají, dokud je test nedokončí. */
function setup() {
  const started: { signal: AbortSignal; finish(plan: GoalPlan): void }[] = [];
  const load = (signal: AbortSignal) =>
    new Promise<ApiResult<GoalPlan>>((resolve) => {
      const finish = (data: GoalPlan) => resolve({ ok: true, data, stateSavedAt: null });
      started.push({ signal, finish });
    });
  return { store: new PlanStore(), started, load };
}

describe("PlanStore", () => {
  it("po návratu na záložku naváže na běžící výpočet a hotový plán si pamatuje", async () => {
    const { store, started, load } = setup();
    const first = store.load("a", load);
    const again = store.load("a", load);
    expect(started).toHaveLength(1);
    started[0]?.finish(planFor("a"));
    expect(await again).toBe(await first);
    expect(store.known("a")).toEqual(planFor("a"));
    // Další save už se počítá znovu, starý plán zatím zůstává.
    store.load("a", load);
    expect(started).toHaveLength(2);
    expect(store.known("a")).toEqual(planFor("a"));
  });

  it("jiný cíl předchozí výpočet zruší a jeho výsledek zahodí", async () => {
    const { store, started, load } = setup();
    const old = store.load("a", load);
    store.load("b", load);
    expect(started.map(({ signal }) => signal.aborted)).toEqual([true, false]);
    started[0]?.finish(planFor("a"));
    await old;
    expect(store.known("a")).toBeNull();
    store.load("b", load);
    expect(started).toHaveLength(2);
  });
});
