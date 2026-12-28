import { describe, expect, it } from "vitest";
import { formatAge, levelProgress, nameFromId } from "../src/web/format.js";

describe("format", () => {
  it("udělá z ID čitelný název", () => {
    expect(nameFromId("MelvorBase:RingSlot1")).toBe("Ring Slot 1");
    expect(nameFromId("MelvorBase:Mining")).toBe("Mining");
  });

  it.each([
    [-500, "0 s"],
    [59_000, "59 s"],
    [60_000, "1 min"],
    [3_600_000, "1 h"],
    [172_800_000, "2 dny"],
  ])("stáří %i ms je %s", (age, text) => {
    expect(formatAge(age)).toBe(text);
  });

  it("spočítá postup k dalšímu levelu", () => {
    const skill = { id: "MelvorBase:Mining" as const, experience: 0, level: 1 };
    expect(levelProgress(skill)).toEqual({ remaining: 83, fraction: 0 });
    expect(levelProgress({ ...skill, experience: 14e6, level: 99 })).toBeNull();
  });
});
