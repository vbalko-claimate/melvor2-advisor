import { describe, expect, it } from "vitest";
import { experienceForLevel, levelForExperience } from "../src/save-reader/experience.js";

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
