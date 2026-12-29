import type { GoalPlan } from "../contracts/advice.js";
import type { ApiResult } from "./api.js";

/** Plán i s krokem o úpravu zpátky se hodí, víc jich hráč nestřídá. */
const LIMIT = 10;

type Load = (signal: AbortSignal) => Promise<ApiResult<GoalPlan>>;

/**
 * Drží plány, i když hráč přejde na jinou záložku. Rozpočítaný plán běží dál
 * a zruší ho až jiný cíl, protože server počítá plány po jednom.
 */
export class PlanStore {
  readonly #plans = new Map<string, GoalPlan>();
  #running: { key: string; request: AbortController; result: Promise<ApiResult<GoalPlan>> } | null =
    null;

  /** Poslední známý plán, i když je z dřívějšího savu. */
  known(key: string): GoalPlan | null {
    return this.#plans.get(key) ?? null;
  }

  load(key: string, load: Load): Promise<ApiResult<GoalPlan>> {
    if (this.#running?.key === key) return this.#running.result;
    this.cancel();
    const request = new AbortController();
    const result = load(request.signal).then((loaded) => {
      if (this.#running?.request === request) this.#running = null;
      if (loaded.ok && !request.signal.aborted) this.#remember(key, loaded.data);
      return loaded;
    });
    this.#running = { key, request, result };
    return result;
  }

  cancel(): void {
    this.#running?.request.abort();
    this.#running = null;
  }

  #remember(key: string, plan: GoalPlan): void {
    this.#plans.delete(key);
    this.#plans.set(key, plan);
    const [oldest] = this.#plans.keys();
    if (this.#plans.size > LIMIT && oldest !== undefined) this.#plans.delete(oldest);
  }
}
