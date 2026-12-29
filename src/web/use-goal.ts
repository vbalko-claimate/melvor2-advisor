import { useCallback, useEffect, useState } from "react";
import type { Goal, GoalPlan } from "../contracts/advice.js";
import type { GoalOptions } from "../contracts/api.js";
import type { GameState } from "../contracts/game-state.js";
import { parseGoal } from "../engine/goal-input.js";
import { type ApiFailure, get, post } from "./api.js";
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

/** Plán k cíli. S každým savem se přepočítá, do té doby zůstává vidět předchozí. */
export function useGoalPlan({ characterId, savedAt }: GameState, goal: Goal | null) {
  const [turn, finish] = useTurn(savedAt);
  const query = goal && JSON.stringify(goal);
  const [loaded, setLoaded] = useState<{ query: string; plan: GoalPlan } | null>(null);
  const [failure, setFailure] = useState<{ query: string; error: ApiFailure } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: nový save znamená nový výpočet
  useEffect(() => {
    if (!query) return;
    const request = new AbortController();
    const load = async () => {
      const result = await post<"POST /api/goals/plan">(
        "/api/goals/plan",
        { character: characterId },
        JSON.parse(query),
        request.signal,
      );
      if (request.signal.aborted) return;
      setFailure(result.ok ? null : { query, error: result.error });
      if (result.ok) setLoaded({ query, plan: result.data });
      finish(turn);
    };
    load();
    return () => request.abort();
  }, [characterId, turn, query]);

  return {
    plan: loaded?.query === query ? loaded.plan : null,
    failure: failure?.query === query ? failure.error : null,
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
