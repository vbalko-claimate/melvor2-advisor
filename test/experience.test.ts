import { describe, expect, it } from "vitest";
import {
  experienceForLevel,
  experienceForTechniqueLevel,
  levelForExperience,
  techniqueLevelForExperience,
} from "../src/save-reader/experience.js";

describe("levelForExperience", () => {
  it.each([
    [0, 1],
    [82, 1],
    [83, 2],
    [1153, 9],
    [1154, 10],
    [101_332, 49],
    [101_333, 50],
    [13_034_430, 98],
    [13_034_431, 99],
    [200_000_000, 99],
  ])("%i XP je level %i", (experience, level) => {
    expect(levelForExperience(experience)).toBe(level);
  });

  it("odmítne level mimo rozsah", () => {
    expect(() => experienceForLevel(100)).toThrow(RangeError);
  });
});

describe("techniqueLevelForExperience", () => {
  it.each([
    [0, 1],
    [123, 1],
    [124, 2],
    [704, 5],
    [8397, 14],
    [9649, 14],
    [1e9, 40],
  ])("%i XP je level techniky %i", (experience, level) => {
    expect(techniqueLevelForExperience(experience)).toBe(level);
  });

  it("práh prvního levelu je nula", () => {
    expect(experienceForTechniqueLevel(1)).toBe(0);
  });
});
