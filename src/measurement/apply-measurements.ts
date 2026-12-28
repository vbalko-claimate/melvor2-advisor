import type { ActionAdvice, Measurement, SkillAdvice } from "../contracts/advice.js";

const MAX_DEVIATION = 0.1;
/** Kratší měření může být mimo jen náhodou. */
const MIN_COMPLETIONS = 200;

/** Akci, která se od měření liší o víc než 10 %, označí za neověřenou. Číslo nechá být. */
export function applyMeasurements(
  advice: SkillAdvice,
  measurements: readonly Measurement[],
): SkillAdvice {
  const check = (action: ActionAdvice) => checkAction(action, measurements);
  return {
    ...advice,
    actions: advice.actions.map(check),
    upcoming: advice.upcoming.map(check),
  };
}

export function checkAction(
  action: ActionAdvice,
  measurements: readonly Measurement[],
): ActionAdvice {
  const measured = measurements.find(
    ({ skill, recipe }) => skill === action.skill && recipe === action.recipe,
  );
  if (!measured || measured.deviation === null) return action;
  const reliable = measured.durationMs / action.msPerCompletion >= MIN_COMPLETIONS;
  if (!reliable || Math.abs(measured.deviation) <= MAX_DEVIATION) return action;
  const percent = Math.round(Math.abs(measured.deviation) * 100);
  const direction = measured.deviation > 0 ? "vyšší" : "nižší";
  const reason = `Skutečná rychlost je o ${percent} % ${direction} než spočtená.`;
  return {
    ...action,
    xpPerHour: {
      ...action.xpPerHour,
      confidence: "estimate",
      notApplied: [...action.xpPerHour.notApplied, { source: "Měření", reason }],
    },
  };
}
