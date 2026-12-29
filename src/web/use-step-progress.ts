import { useEffect, useMemo, useState } from "react";
import type { Goal, GoalStep } from "../contracts/advice.js";
import type { GameState } from "../contracts/game-state.js";
import { targetKey } from "../engine/plan-choices.js";
import { measurer } from "../engine/step-progress.js";
import { progressOf, type Starts, type StepProgress, withStarts } from "./step-progress.js";

/** U kolika naposledy zobrazených cílů si pamatovat začátky. */
const GOAL_LIMIT = 10;
type Saved = [goal: string, starts: Starts][];

/** Průběh kroků podle ID. Začátky tréninků si prohlížeč pamatuje, aby přežily obnovení stránky. */
export function useStepProgress(
  state: GameState,
  goal: Goal,
  steps: readonly GoalStep[],
): ReadonlyMap<string, StepProgress> {
  const storage = `starts:${state.characterId}`;
  const target = targetKey(goal);
  const [saved] = useState(() => read(storage).find(([key]) => key === target)?.[1] ?? {});
  const [known, setKnown] = useState<Starts>(saved);
  const starts = withStarts(steps, known);
  if (starts !== known) setKnown(starts);
  useEffect(() => {
    const others = read(storage).filter(([key]) => key !== target);
    try {
      const next: Saved = [[target, starts], ...others].slice(0, GOAL_LIMIT) as Saved;
      localStorage.setItem(storage, JSON.stringify(next));
    } catch {
      // Bez úložiště se procenta počítají od otevření stránky.
    }
  }, [storage, target, starts]);
  return useMemo(() => {
    const amountOf = measurer(state);
    return new Map(steps.map((step) => [step.id, progressOf(step, amountOf, starts)]));
  }, [state, steps, starts]);
}

function read(storage: string): Saved {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storage) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter(
      (entry) => Array.isArray(entry) && typeof entry[0] === "string" && isStarts(entry[1]),
    );
  } catch {
    return [];
  }
}

const isStarts = (value: unknown): value is Starts =>
  typeof value === "object" &&
  value !== null &&
  Object.values(value).every((entry) => typeof entry === "number");
