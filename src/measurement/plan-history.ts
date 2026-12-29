import type { DoneStep, Goal, GoalPlan, StepSource } from "../contracts/advice.js";
import type { GameState } from "../contracts/game-state.js";
import { targetKey } from "../engine/plan-choices.js";
import { measurer } from "../engine/step-progress.js";
import { readJson, writeJson } from "./json-file.js";

/** Kolik naposledy otevřených cílů u jedné postavy sledovat. */
const GOAL_LIMIT = 5;
/** Kolik splněných kroků si u cíle pamatovat. */
const STEP_LIMIT = 100;
/** Zvedne se při každé změně tvaru. Starší záznamy se pak nenačtou. */
const VERSION = 1;

interface OpenStep {
  id: string;
  description: string;
  source: StepSource;
  target: number;
}

export interface TrackedGoal {
  characterId: string;
  goal: string;
  /** Měřitelné kroky, které podle posledního plánu zbývají. */
  open: OpenStep[];
  /** Splněné kroky od nejnovějšího. */
  done: DoneStep[];
}

export interface PlanHistoryStore {
  load(): Promise<TrackedGoal[]>;
  save(goals: readonly TrackedGoal[]): Promise<void>;
}

/**
 * Pamatuje si, co hráč kvůli cíli splnil. Nový plán to neví: vytěžené uhlí se spotřebuje
 * a krok z něj zmizí, i když bez něj by se dál nedošlo.
 */
export class PlanHistory {
  /** Od naposledy otevřeného. */
  #goals: TrackedGoal[];
  readonly #store: PlanHistoryStore | null;
  #writing: Promise<void> = Promise.resolve();

  constructor(goals: readonly TrackedGoal[] = [], store: PlanHistoryStore | null = null) {
    this.#goals = [...goals];
    this.#store = store;
  }

  /** Začne hlídat zbývající kroky plánu. */
  follow({ characterId }: GameState, goal: Goal, plan: GoalPlan): void {
    const key = targetKey(goal);
    const isSame = (own: TrackedGoal) => own.characterId === characterId && own.goal === key;
    const known = this.#goals.find(isSame);
    const done = known?.done ?? [];
    if (plan.status !== "planned") return;
    const open = plan.steps.flatMap(({ id, description, measure, done: isDone }) =>
      measure && !isDone
        ? [{ id, description, source: measure.source, target: measure.target }]
        : [],
    );
    if (known && known === this.#goals[0] && JSON.stringify(known.open) === JSON.stringify(open)) {
      return;
    }
    const others = this.#goals.filter((own) => !isSame(own));
    const mine = others.filter((own) => own.characterId === characterId).slice(0, GOAL_LIMIT - 1);
    this.#goals = [
      { characterId, goal: key, open, done },
      ...others.filter((own) => own.characterId !== characterId || mine.includes(own)),
    ];
    this.#save();
  }

  /** Splněné kroky cíle od nejnovějšího. */
  done(characterId: string, goal: Goal): DoneStep[] {
    const key = targetKey(goal);
    return (
      this.#goals.find((own) => own.characterId === characterId && own.goal === key)?.done ?? []
    );
  }

  /** Projde nový save a splněné kroky si poznamená. */
  record(state: GameState): void {
    const amountOf = measurer(state);
    let hasChanged = false;
    this.#goals = this.#goals.map((entry) => {
      if (entry.characterId !== state.characterId) return entry;
      const isMet = ({ source, target }: OpenStep) => amountOf(source) >= target;
      const met = entry.open.filter(isMet);
      if (met.length === 0) return entry;
      hasChanged = true;
      const fresh = met.map(({ id, description }) => ({ id, description, doneAt: state.savedAt }));
      // Stejný krok se po čase může vrátit s vyšším počtem, stačí jeho poslední splnění.
      const older = entry.done.filter(({ id }) => !met.some((step) => step.id === id));
      return {
        ...entry,
        open: entry.open.filter((step) => !met.includes(step)),
        done: [...fresh.reverse(), ...older].slice(0, STEP_LIMIT),
      };
    });
    if (hasChanged) this.#save();
  }

  /** Zápisy jdou po jednom, aby si nepřepsaly rozepsaný soubor. */
  #save(): void {
    this.#writing = this.#writing
      .then(() => this.#store?.save(this.#goals))
      .catch((error: NodeJS.ErrnoException) => {
        console.error("Splněné kroky plánu nejde uložit:", error.code ?? "chyba");
      });
  }
}

/** Soubor mimo složku hry. */
export function filePlanHistoryStore(path: string): PlanHistoryStore {
  return {
    async load() {
      const stored = (await readJson(path)) as { version?: unknown; goals?: unknown } | null;
      if (stored?.version !== VERSION || !Array.isArray(stored.goals)) return [];
      return stored.goals.filter(isTracked);
    },
    save: (goals) => writeJson(path, { version: VERSION, goals }),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const areText = (...values: unknown[]) => values.every((value) => typeof value === "string");

function isTracked(value: unknown): value is TrackedGoal {
  if (!isRecord(value) || !areText(value.characterId, value.goal)) return false;
  const { open, done } = value;
  return (
    Array.isArray(open) &&
    open.every(
      (step) =>
        isRecord(step) &&
        areText(step.id, step.description) &&
        isRecord(step.source) &&
        typeof step.target === "number",
    ) &&
    Array.isArray(done) &&
    done.every((step) => isRecord(step) && areText(step.id, step.description, step.doneAt))
  );
}
