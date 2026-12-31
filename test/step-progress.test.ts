import { describe, expect, it } from "vitest";
import type { GoalStep, StepMeasure } from "../src/contracts/advice.js";
import { progressOf, withStarts } from "../src/web/step-progress.js";
import { id } from "./support/game-data-source.js";

const step = (measure: StepMeasure | null, estimatedMs: number | null = 1000): GoalStep => ({
  id: "krok",
  dependsOn: [],
  description: "krok",
  note: null,
  estimatedMs,
  done: false,
  ready: true,
  training: null,
  fight: null,
  making: null,
  measure,
  activities: [],
  combat: null,
  loadout: null,
});
const item = (value: number, target: number): StepMeasure => ({
  source: { type: "item", item: id("Net") },
  value,
  target,
});
const training: StepMeasure = {
  source: { type: "experience", skill: id("Hunting") },
  value: 600,
  target: 1000,
};

describe("progressOf", () => {
  it("počítá kusy z celého počtu a čas zkracuje podle toho, co přibylo od sestavení plánu", () => {
    expect(progressOf(step(item(100, 200)), () => 150, {})).toMatchObject({
      percent: 75,
      leftMs: 500,
      count: { value: 150, target: 200 },
    });
    // 99,5 % ještě není hotovo.
    expect(progressOf(step(item(0, 200)), () => 199, {}).percent).toBe(99);
    expect(progressOf(step(item(0, 200)), () => 250, {})).toMatchObject({
      percent: 100,
      leftMs: 0,
    });
    // Když kusy ubyly, čas zase naroste.
    expect(progressOf(step(item(100, 200)), () => 50, {}).leftMs).toBe(1500);
  });

  it("trénink počítá od XP na jeho začátku", () => {
    expect(progressOf(step(training), () => 800, { krok: 200 })).toMatchObject({
      percent: 75,
      leftMs: 500,
      count: null,
    });
    // Vyšší level čeká na nižší, dokud k němu XP nedojdou.
    expect(progressOf(step(training), () => 300, {})).toMatchObject({ percent: 0, leftMs: 1000 });
  });

  it("bez měření nebo odhadu nic nepředstírá", () => {
    expect(progressOf(step(null), () => 5, {})).toMatchObject({ percent: null, leftMs: 1000 });
    expect(progressOf(step(item(0, 10), null), () => 5, {})).toMatchObject({
      percent: 50,
      leftMs: null,
    });
  });

  it("začátek tréninku si zapamatuje jen jednou", () => {
    const first = withStarts([step(training), step(item(0, 5))], {});
    expect(first).toEqual({ krok: 600 });
    expect(withStarts([step({ ...training, value: 900 })], first)).toBe(first);
  });
});
