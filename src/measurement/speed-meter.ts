import type { Measurement } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";

/** Delší mezera znamená offline postup nebo výpadek, během kterého se mohlo změnit cokoliv. */
const MAX_GAP_MS = 60_000;

interface Point {
  savedAt: string;
  skill: GameId;
  recipe: GameId;
  experience: number;
  timeSpentMs: number;
  expected: number | null;
}

/** Úsek mezi dvěma savy, který prošel kontrolou. */
export interface SpeedSample {
  skill: GameId;
  recipe: GameId;
  xp: number;
  durationMs: number;
  expected: number | null;
}

interface Segment {
  from: Point;
  to: Point;
  samples: number;
  xp: number;
  durationMs: number;
}

/**
 * Měří XP/h z po sobě jdoucích savů. Čas bere z počítadla hry, takže pauzy nezapočítá.
 * Pro každou akci drží poslední úsek se stejnou spočtenou rychlostí, tedy se stejnými bonusy.
 */
export class SpeedMeter {
  readonly #segments = new Map<string, Segment>();
  #previous: Point | null = null;

  /** Vrátí nový úsek, nebo null, když z něj měřit nejde. */
  record(state: GameState, expected: number | null): SpeedSample | null {
    const from = this.#previous;
    const to = pointOf(state, expected);
    this.#previous = to;
    if (!from || !to || from.skill !== to.skill || from.recipe !== to.recipe) return null;
    if (from.expected !== to.expected) return null;

    const durationMs = to.timeSpentMs - from.timeSpentMs;
    const xp = to.experience - from.experience;
    const gap = Date.parse(to.savedAt) - Date.parse(from.savedAt);
    if (durationMs <= 0 || xp < 0) return null;
    if (gap <= 0 || gap > MAX_GAP_MS || durationMs > MAX_GAP_MS) return null;

    const key = `${to.skill} ${to.recipe}`;
    const known = this.#segments.get(key);
    const segment =
      known && known.to.expected === to.expected
        ? known
        : { from, to, samples: 0, xp: 0, durationMs: 0 };
    segment.to = to;
    segment.samples++;
    segment.xp += xp;
    segment.durationMs += durationMs;
    this.#segments.set(key, segment);
    return { skill: to.skill, recipe: to.recipe, xp, durationMs, expected };
  }

  /** Od nejnovějšího. */
  measurements(): Measurement[] {
    return [...this.#segments.values()]
      .map(({ from, to, samples, xp, durationMs }) => {
        const xpPerHour = (xp / durationMs) * 3_600_000;
        return {
          skill: to.skill,
          recipe: to.recipe,
          from: from.savedAt,
          to: to.savedAt,
          samples,
          durationMs,
          xpPerHour,
          deviation: to.expected ? xpPerHour / to.expected - 1 : null,
        };
      })
      .sort((a, b) => b.to.localeCompare(a.to));
  }
}

function pointOf(state: GameState, expected: number | null): Point | null {
  const { entity: skill, recipe } = state.activeAction ?? {};
  if (!skill || !recipe) return null;
  const experience = state.skills.find(({ id }) => id === skill)?.experience;
  const timeSpentMs = state.statistics.find((entry) => entry.skill === skill)?.timeSpentMs;
  if (experience === undefined || !timeSpentMs) return null;
  return { savedAt: state.savedAt, skill, recipe, experience, timeSpentMs, expected };
}
