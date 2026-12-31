import type { Chore } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { ASTROLOGY, constellationNodes } from "./astrology.js";
import { backgroundTips } from "./background-tips.js";
import { count } from "./numbers.js";
import { FARMING, RANCHING } from "./passive.js";

/** Jak často hráč asi sklízí. Stejně začíná i přehled Farmingu. */
const VISIT_MS = 8 * 3_600_000;

interface ChoreOptions {
  excludedSkills: readonly GameId[];
  /** Čas v ms. Úroda mohla od uložení hry dozrát. */
  now: number;
}

/** Drobnosti, které jde udělat hned: volné body v Astrology, záhony a ohrady. */
export function findChores(
  state: GameState,
  data: GameData,
  { excludedSkills, now }: ChoreOptions,
): Chore[] {
  return [
    ...(excludedSkills.includes(ASTROLOGY) ? [] : freePoints(state, data)),
    ...[FARMING, RANCHING]
      .filter((skill) => !excludedSkills.includes(skill))
      .flatMap((skill) => backgroundTips(state, data, skill, { now, visitMs: VISIT_MS }))
      .filter(({ isReady }) => isReady),
  ];
}

function freePoints(state: GameState, data: GameData): Chore[] {
  return constellationNodes(state, data).flatMap(({ name, points, open }): Chore[] => {
    const usable = Math.min(points, open.length);
    if (usable === 0) return [];
    const nodes = open.map(({ node }) => node).join(", ");
    return [
      {
        kind: "astrology",
        skill: ASTROLOGY,
        text: `Odemkni ${count(usable, "uzel", "uzly", "uzlů")} v souhvězdí ${name}`,
        detail: open.length > usable ? `Vybrat můžeš z ${nodes}.` : `${nodes}.`,
        isReady: true,
        xpPerHour: null,
      },
    ];
  });
}
