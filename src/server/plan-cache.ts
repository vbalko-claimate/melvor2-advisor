import type { Goal, GoalPlan } from "../contracts/advice.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { planSituation, refreshPlan } from "../engine/refresh-plan.js";
import { AbandonedError } from "./combat-service.js";

/** Po téhle době herních savů se plán sestaví znovu, i když se nic podstatného nezměnilo. */
const REFRESH_MS = 10 * 60_000;
const LIMIT = 10;

interface Entry {
  situation: string;
  savedAt: number;
  plan: Promise<GoalPlan>;
}

/** Drží plány mezi savy. Dlouhé hledání se opakuje, až když se změní něco, na čem cesta závisí. */
export class PlanCache {
  readonly #entries = new Map<string, Entry>();

  async plan(
    state: GameState,
    data: GameData,
    goal: Goal,
    compute: () => Promise<GoalPlan>,
  ): Promise<GoalPlan> {
    const key = JSON.stringify([state.characterId, data.sourceFingerprint, goal]);
    const situation = planSituation(state);
    const savedAt = Date.parse(state.savedAt);
    const known = this.#entries.get(key);
    if (known?.situation === situation && Math.abs(savedAt - known.savedAt) < REFRESH_MS) {
      const plan = await known.plan.catch((error: unknown) => {
        // Kdo se ptal první, odešel dřív, než na něj došla řada.
        if (error instanceof AbandonedError) return null;
        throw error;
      });
      const refreshed = plan && refreshPlan(plan, state);
      if (refreshed) return refreshed;
      // Mezitím mohl nový plán začít počítat jiný dotaz.
      const newer = this.#entries.get(key);
      if (newer && newer !== known) return this.plan(state, data, goal, compute);
    }
    const entry: Entry = { situation, savedAt, plan: compute() };
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    const [oldest] = this.#entries.keys();
    if (this.#entries.size > LIMIT && oldest !== undefined) this.#entries.delete(oldest);
    entry.plan.catch(() => {
      if (this.#entries.get(key) === entry) this.#entries.delete(key);
    });
    return entry.plan;
  }
}
