import { useCallback, useEffect, useMemo, useState } from "react";
import type { Goal, GoalPlan } from "../contracts/advice.js";
import type { GoalOptions } from "../contracts/api.js";
import type { GameState } from "../contracts/game-state.js";
import { parseGoal } from "../engine/goal-input.js";
import { type ApiFailure, get, post } from "./api.js";
import { PlanStore } from "./plan-store.js";
import { recall, remember } from "./remember.js";
import { useTurn } from "./use-turn.js";

/** Zvolený cíl si prohlížeč pamatuje pro každou postavu zvlášť. */
export function useGoal(characterId: string): [Goal | null, (goal: Goal | null) => void] {
  const key = `goal:${characterId}`;
  const [goal, setGoal] = useState(() => readGoal(key));
  const update = useCallback(
    (next: Goal | null) => {
      setGoal(next);
      try {
        if (next) localStorage.setItem(key, JSON.stringify(next));
        else localStorage.removeItem(key);
      } catch {
        // Bez úložiště platí cíl jen do obnovení stránky.
      }
    },
    [key],
  );
  return [goal, update];
}

/** Nastaví cíl a přejde na jeho plán. */
export function usePlanner(characterId: string): (goal: Goal) => void {
  const [, setGoal] = useGoal(characterId);
  return (goal) => {
    setGoal(goal);
    window.location.hash = "cile";
  };
}

export function readGoal(key: string): Goal | null {
  try {
    return parseGoal(JSON.parse(localStorage.getItem(key) ?? "null"));
  } catch {
    return null;
  }
}

const plans = new PlanStore();

/** Plán k cíli. S každým savem se přepočítá, do té doby zůstává vidět předchozí. */
export function useGoalPlan({ characterId, savedAt }: GameState, goal: Goal | null) {
  const [turn, finish] = useTurn(savedAt);
  const query = goal && JSON.stringify(goal);
  const key = `${characterId} ${query}`;
  const [loaded, setLoaded] = useState<{ key: string; plan: GoalPlan } | null>(null);
  const [failure, setFailure] = useState<{ key: string; error: ApiFailure } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: nový save znamená nový výpočet
  useEffect(() => {
    if (!query) {
      plans.cancel();
      return;
    }
    let active = true;
    const load = async () => {
      const result = await plans.load(key, (signal) =>
        post<"POST /api/goals/plan">(
          "/api/goals/plan",
          { character: characterId },
          JSON.parse(query),
          signal,
        ),
      );
      if (!active) return;
      setFailure(result.ok ? null : { key, error: result.error });
      if (result.ok) {
        setLoaded({ key, plan: result.data });
        remember("plan", key, result.data);
      }
      finish(turn);
    };
    load();
    return () => {
      active = false;
    };
  }, [characterId, turn, query]);

  const stored = useMemo(() => recall<GoalPlan>("plan", key), [key]);
  return {
    plan: loaded?.key === key ? loaded.plan : (plans.known(key) ?? stored),
    failure: failure?.key === key ? failure.error : null,
  };
}

export function useGoalOptions(characterId: string) {
  const [options, setOptions] = useState<GoalOptions | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  useEffect(() => {
    let active = true;
    get<"GET /api/goals">("/api/goals", { character: characterId }).then((result) => {
      if (!active) return;
      if (result.ok) setOptions(result.data);
      setFailure(result.ok ? null : result.error);
    });
    return () => {
      active = false;
    };
  }, [characterId]);
  return { options, failure };
}
