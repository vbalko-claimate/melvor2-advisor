import type { Chore } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { ASTROLOGY, constellationNodes } from "./astrology.js";
import { ownedQuantities } from "./owned.js";
import { FARMING, passiveAdvice } from "./passive.js";

interface ChoreOptions {
  excludedSkills: readonly GameId[];
  /** Čas v ms. Úroda mohla od uložení hry dozrát. */
  now: number;
}

/** Drobnosti, které jde udělat hned: volné body v Astrology a záhony. */
export function findChores(
  state: GameState,
  data: GameData,
  { excludedSkills, now }: ChoreOptions,
): Chore[] {
  return [
    ...(excludedSkills.includes(ASTROLOGY) ? [] : freePoints(state, data)),
    ...(excludedSkills.includes(FARMING) ? [] : plotChores(state, data, now)),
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
      },
    ];
  });
}

function plotChores(state: GameState, data: GameData, now: number): Chore[] {
  const advice = passiveAdvice(state, data, FARMING);
  if (!advice) return [];
  const { crops, plots } = data.farming;
  const owned = ownedQuantities(state);
  const ready = advice.running.filter(
    ({ status, readyAt }) =>
      status === "ready" || (status === "growing" && readyAt && Date.parse(readyAt) <= now),
  );
  const harvest: Chore[] =
    ready.length === 0
      ? []
      : [
          {
            kind: "harvest",
            skill: FARMING,
            text: `Skliď ${count(ready.length, "záhon", "záhony", "záhonů")}`,
            detail: `${ready.map(({ name, content }) => (content ? `${name}: ${content}` : name)).join(", ")}.`,
          },
        ];
  const sow = advice.groups.flatMap(({ id, name, options }): Chore[] => {
    const empty = state.farmPlots.filter(
      ({ plot, status }) => status === "empty" && plots.get(plot)?.category === id,
    );
    if (empty.length === 0) return [];
    // Možnosti už jsou seřazené od nejvýhodnější.
    const best = options.find(
      (option) =>
        option.availability === "met" &&
        crops
          .get(option.id)
          ?.recipe.ingredients.every((entry) => (owned.get(entry.id) ?? 0) >= entry.quantity),
    );
    return [
      {
        kind: "sow",
        skill: FARMING,
        text: `Osaď ${count(empty.length, "prázdný záhon", "prázdné záhony", "prázdných záhonů")}: ${name}`,
        detail: best
          ? `Z toho, na co máš suroviny, dá nejvíc XP ${best.name}.`
          : "Na žádnou odemčenou plodinu teď nemáš suroviny.",
      },
    ];
  });
  return [...harvest, ...sow];
}

const count = (value: number, one: string, few: string, many: string): string =>
  `${value} ${value === 1 ? one : value < 5 ? few : many}`;
