import { describe, expect, it } from "vitest";
import type { ActionAdvice, GoalStep, SkillAdvice } from "../src/contracts/advice.js";
import { recipeId } from "../src/engine/plan-choices.js";
import { actionFor } from "../src/web/step-launch.js";
import { id } from "./support/game-data-source.js";

const SKILL = id("Fletching");
const action = (name: string, missing: string[] = [], availability = "met") =>
  ({
    skill: SKILL,
    recipe: id(name),
    name,
    availability,
    supplies: { missing: missing.map((item) => ({ id: id(item), quantity: 1 })), lastsForMs: 0 },
  }) as unknown as ActionAdvice;
const advice = (actions: ActionAdvice[]) =>
  ({ skill: SKILL, recommended: id("Bow"), actions }) as unknown as SkillAdvice;
const making = (name: string) => ({ making: { recipe: id(name) } }) as unknown as GoalStep;
const training = { making: null } as unknown as GoalStep;

describe("actionFor", () => {
  it("u výroby pustí přesně její recept, i když se doporučuje jiný", () => {
    const all = advice([action("Bow"), action("Arrows")]);
    expect(actionFor(making("Arrows"), all, []).action?.name).toBe("Arrows");
  });

  it("řekne, proč výrobu pustit nejde", () => {
    const all = advice([action("Arrows", ["Shaft"]), action("Bolts", [], "unknown")]);
    expect(actionFor(making("Arrows"), all, []).refusal).toContain("chybí Shaft");
    expect(actionFor(making("Bolts"), all, []).refusal).toContain("podmínky");
    expect(actionFor(making("Neznámý"), all, []).refusal).toContain("podmínky");
  });

  it("trénink vezme doporučenou akci, kterou plán nemá vypnutou", () => {
    const all = advice([action("Arrows"), action("Bow")]);
    expect(actionFor(training, all, []).action?.name).toBe("Bow");
    const avoid = [{ id: recipeId(SKILL, id("Bow")), name: "Bow" }];
    expect(actionFor(training, all, avoid).action?.name).toBe("Arrows");
    expect(actionFor(training, advice([action("Bow", ["Log"])]), []).action).toBeNull();
  });

  it("trénink dá přednost činnosti, na kterou plán chystal suroviny", () => {
    const planned = {
      making: null,
      activities: [{ id: recipeId(SKILL, id("Arrows")), name: "Arrows" }],
    } as unknown as GoalStep;
    const all = advice([action("Bow"), action("Arrows")]);
    expect(actionFor(planned, all, []).action?.name).toBe("Arrows");
    const empty = advice([action("Bow"), action("Arrows", ["Shaft"])]);
    expect(actionFor(planned, empty, []).action?.name).toBe("Bow");
  });
});
