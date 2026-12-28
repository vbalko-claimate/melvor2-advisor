import { describe, expect, it } from "vitest";
import type { ActionAdvice, SkillAdvice } from "../src/contracts/advice.js";
import type { GameState } from "../src/contracts/game-state.js";
import { applyMeasurements } from "../src/measurement/apply-measurements.js";
import { SpeedMeter } from "../src/measurement/speed-meter.js";
import { decodeState } from "../src/save-reader/decode-state.js";
import { parseRawSave } from "../src/save-reader/parse-save.js";
import { id } from "./support/game-data-source.js";
import { writeRawSave } from "./support/save-writer.js";

const MINING = id("Mining");
const empty = decodeState(parseRawSave(writeRawSave({ entities: {} })));

/** Stav v čase `at` sekund, kdy má skill odehráno `played` sekund. */
const point = (at: number, played: number, experience: number, recipe = "Gold"): GameState => ({
  ...empty,
  savedAt: new Date(at * 1000).toISOString(),
  skills: [{ id: MINING, experience, level: 1 }],
  statistics: [{ skill: MINING, timeSpentMs: 1_000_000 + played * 1000, values: [] }],
  activeAction: { entity: MINING, name: recipe, recipe: id(recipe) },
});
function measure(...points: [GameState, number?][]) {
  const meter = new SpeedMeter();
  for (const [state, expected = 3600] of points) meter.record(state, expected);
  return meter.measurements();
}

describe("SpeedMeter", () => {
  it("spočítá rychlost, délku a odchylku", () => {
    const [result] = measure([point(0, 0, 0)], [point(10, 10, 10)], [point(20, 20, 24)]);
    expect(result).toMatchObject({ recipe: id("Gold"), samples: 2, durationMs: 20_000 });
    expect(result?.xpPerHour).toBeCloseTo(4320);
    expect(result?.deviation).toBeCloseTo(0.2);
  });

  it("pauza měření nezkreslí", () => {
    const [result] = measure(
      [point(0, 0, 0)],
      [point(10, 10, 10)],
      [point(20, 10, 10)],
      [point(30, 20, 20)],
    );
    expect(result).toMatchObject({ samples: 2, durationMs: 20_000 });
    expect(result?.xpPerHour).toBeCloseTo(3600);
  });

  it("offline postup vynechá a pokračuje v měření", () => {
    const [result] = measure(
      [point(0, 0, 0)],
      [point(10, 10, 10)],
      [point(7210, 7210, 99_999)],
      [point(7220, 7220, 100_009)],
    );
    expect(result).toMatchObject({ samples: 2, durationMs: 20_000 });
    expect(result?.xpPerHour).toBeCloseTo(3600);
  });

  it("offline postup připsaný krátce po sobě taky vynechá", () => {
    expect(measure([point(0, 0, 0)], [point(10, 7200, 9999)])).toEqual([]);
  });

  it("úsek se změnou akce zahodí a akce měří zvlášť", () => {
    const results = measure(
      [point(0, 0, 0)],
      [point(10, 10, 10)],
      [point(20, 20, 500, "Coal")],
      [point(30, 30, 520, "Coal")],
    );
    expect(results.map(({ recipe, xpPerHour }) => [recipe, Math.round(xpPerHour)])).toEqual([
      [id("Coal"), 7200],
      [id("Gold"), 3600],
    ]);
  });

  it("po změně bonusů začne měřit znovu", () => {
    const results = measure(
      [point(0, 0, 0)],
      [point(10, 10, 10)],
      [point(20, 20, 25), 7200],
      [point(30, 30, 45), 7200],
    );
    expect(results).toMatchObject([{ samples: 1, deviation: expect.closeTo(0) }]);
  });

  it("bez rozpoznané akce neměří", () => {
    const unknown = { ...point(10, 10, 10), activeAction: null };
    expect(measure([point(0, 0, 0)], [unknown], [point(20, 20, 20)])).toEqual([]);
  });
});

describe("applyMeasurements", () => {
  const action: ActionAdvice = {
    skill: MINING,
    recipe: id("Gold"),
    name: "Gold",
    msPerCompletion: 1000,
    xpPerCompletion: 1,
    successChance: 1,
    availability: "met",
    requirements: [],
    xpPerHour: {
      formulaId: "x",
      confidence: "verified",
      base: 1,
      applied: [],
      notApplied: [],
      result: 3600,
    },
    gpPerHour: null,
    consumedTool: null,
    risky: false,
    supplies: null,
    correction: null,
  };
  const advice: SkillAdvice = {
    skill: MINING,
    metric: "xpPerHour",
    recommended: null,
    actions: [action],
    upcoming: [],
    withoutModel: [],
    unreadSources: [],
  };
  const confidence = (deviation: number, seconds: number) => {
    const measurement = {
      skill: MINING,
      recipe: id("Gold"),
      from: "",
      to: "",
      samples: 1,
      durationMs: seconds * 1000,
      xpPerHour: 1,
      deviation,
    };
    const checked = applyMeasurements(advice, [measurement]).actions[0]?.xpPerHour;
    expect(checked?.result).toBe(3600);
    return checked?.confidence;
  };

  it("velká odchylka zruší ověření, malá nebo krátce měřená ne", () => {
    expect(confidence(-0.2, 1000)).toBe("estimate");
    expect(confidence(0.05, 1000)).toBe("verified");
    expect(confidence(0.5, 60)).toBe("verified");
  });
});
