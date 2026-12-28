import { useCallback, useEffect, useState } from "react";
import type { Goal, Measurement, NextStep } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";
import { type ApiFailure, get } from "./api.js";

interface Loaded {
  steps: NextStep[];
  measurements: Measurement[];
}

/** Návrhy napříč skilly, které počítají i s cílem. Přepočítají se s každým novým savem. */
export function useNextSteps(
  { characterId, savedAt }: GameState,
  excluded: readonly GameId[],
  goal: Goal | null,
) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: nový save znamená nový výpočet
  useEffect(() => {
    let active = true;
    const load = async () => {
      const [steps, measurements] = await Promise.all([
        get<"GET /api/advice/next">("/api/advice/next", {
          character: characterId,
          exclude: excluded,
          ...(goal && { goal: JSON.stringify(goal) }),
        }),
        get<"GET /api/measurements">("/api/measurements", { character: characterId }),
      ]);
      if (!active) return;
      setFailure(steps.ok ? null : steps.error);
      if (steps.ok) {
        setLoaded({ steps: steps.data, measurements: measurements.ok ? measurements.data : [] });
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [characterId, savedAt, excluded, goal]);

  return { loaded, failure };
}

/** Vyřazené skilly si prohlížeč pamatuje pro každou postavu zvlášť. */
export function useExcludedSkills(characterId: string): [GameId[], (skills: GameId[]) => void] {
  const key = `excluded-skills:${characterId}`;
  const [excluded, setExcluded] = useState(() => readSkills(key));
  const update = useCallback(
    (skills: GameId[]) => {
      setExcluded(skills);
      try {
        localStorage.setItem(key, JSON.stringify(skills));
      } catch {
        // Bez úložiště platí výběr jen do obnovení stránky.
      }
    },
    [key],
  );
  return [excluded, update];
}

function readSkills(key: string): GameId[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored.filter((id): id is GameId => typeof id === "string" && id.includes(":"));
  } catch {
    return [];
  }
}
