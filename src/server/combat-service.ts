import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import type { Report } from "../engine/progress.js";
import type { CombatRequest, CombatResult, CombatTask } from "./combat-tasks.js";

export interface CombatRunner {
  run(request: CombatRequest, report?: Report): Promise<CombatResult<CombatTask>>;
}

/** Kolik výsledků si pamatovat, než se zahodí nejstarší. */
const CACHE_LIMIT = 60;
/** Kolik posledních hlášení o průběhu ukázat. */
const PROGRESS_LIMIT = 5;

interface Job {
  key: string;
  state: GameState;
  data: GameData;
  task: CombatTask;
  waiting: number;
  result: Promise<CombatResult<CombatTask>>;
  resolve(result: CombatResult<CombatTask>): void;
  reject(error: unknown): void;
}

/** Úlohu, na kterou už nikdo nečeká, nemá smysl počítat. */
export class AbandonedError extends Error {}

/** Rozdělí výpočty tak, aby sestava nečekala na dlouhé hledání nákupů nebo plán k cíli. */
export class CombatService {
  readonly #main: CombatQueue;
  readonly #slow: CombatQueue;

  constructor(main: CombatRunner, slow: CombatRunner) {
    this.#main = new CombatQueue(main);
    this.#slow = new CombatQueue(slow);
  }

  compute<T extends CombatTask>(
    state: GameState,
    data: GameData,
    task: T,
    signal?: AbortSignal,
  ): Promise<CombatResult<T>> {
    const queue = task.type === "upgrades" || task.type === "plan" ? this.#slow : this.#main;
    return queue.compute(state, data, task, signal);
  }

  /** Co dělá právě běžící dlouhý výpočet, nejnovější poslední. Prázdné, když žádný neběží. */
  progress(): readonly string[] {
    return this.#slow.progress;
  }
}

/** Počítá úlohy po jedné a pamatuje si výsledky pro stejný save. */
class CombatQueue {
  readonly #runner: CombatRunner;
  readonly #jobs = new Map<string, Job>();
  readonly #queue: Job[] = [];
  progress: readonly string[] = [];
  #busy = false;
  /** Data, která runner naposledy dostal. */
  #sent: GameData | null = null;

  constructor(runner: CombatRunner) {
    this.#runner = runner;
  }

  compute<T extends CombatTask>(
    state: GameState,
    data: GameData,
    task: T,
    signal?: AbortSignal,
  ): Promise<CombatResult<T>> {
    const version = [state.characterId, state.savedAt, data.sourceFingerprint];
    const key = JSON.stringify([...version, task]);
    const job = this.#jobs.get(key) ?? this.#add(key, state, data, task);
    job.waiting += 1;
    signal?.addEventListener("abort", () => this.#leave(job), { once: true });
    this.#next();
    return job.result as Promise<CombatResult<T>>;
  }

  #add(key: string, state: GameState, data: GameData, task: CombatTask): Job {
    let resolve: Job["resolve"] = () => {};
    let reject: Job["reject"] = () => {};
    const result = new Promise<CombatResult<CombatTask>>((onResult, onError) => {
      resolve = onResult;
      reject = onError;
    });
    const job: Job = { key, state, data, task, waiting: 0, result, resolve, reject };
    this.#jobs.set(key, job);
    this.#queue.push(job);
    const [oldest] = this.#jobs.keys();
    if (this.#jobs.size > CACHE_LIMIT && oldest !== undefined) this.#jobs.delete(oldest);
    return job;
  }

  #leave(job: Job): void {
    job.waiting -= 1;
    const position = this.#queue.indexOf(job);
    if (job.waiting > 0 || position < 0) return;
    this.#queue.splice(position, 1);
    this.#forget(job);
    job.reject(new AbandonedError("Na výsledek už nikdo nečeká."));
  }

  async #next(): Promise<void> {
    if (this.#busy) return;
    // Na sestavu a plán hráč čeká jako první, seznam nepřátel a nákupy počkají.
    const urgent = this.#queue.findIndex(
      ({ task }) => task.type === "gear" || task.type === "plan",
    );
    const [job] = this.#queue.splice(Math.max(0, urgent), 1);
    if (!job) return;
    this.#busy = true;
    const { data, state, task } = job;
    try {
      const fresh = this.#sent === data ? null : data;
      this.#sent = data;
      job.resolve(await this.#runner.run({ data: fresh, state, task }, this.#report));
    } catch (error) {
      // Nové vlákno data ještě nemá a chyba se nemá pamatovat.
      this.#sent = null;
      this.#forget(job);
      job.reject(error);
    }
    this.#busy = false;
    this.progress = [];
    this.#next();
  }

  readonly #report: Report = (text) => {
    // Opakovaný řádek se jen přesune na konec.
    const others = this.progress.filter((line) => line !== text);
    this.progress = [...others, text].slice(-PROGRESS_LIMIT);
  };

  #forget(job: Job): void {
    if (this.#jobs.get(job.key) === job) this.#jobs.delete(job.key);
  }
}
