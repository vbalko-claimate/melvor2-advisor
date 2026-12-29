import { useCallback, useEffect, useState } from "react";
import type { Goal, Measurement, NextAdvice, UnattendedAdvice } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";
import { type ApiFailure, get } from "./api.js";
import { recall, remember } from "./remember.js";
import { useTurn } from "./use-turn.js";

interface Loaded extends NextAdvice {
  measurements: Measurement[];
}

/**
 * Návrhy, které počítají i s cílem. Přepočítají se s každým novým savem.
 * Souboje se napoprvé hledají vteřiny, do té doby jsou vidět jen skilly.
 */
export function useNextSteps(
  { characterId, savedAt }: GameState,
  excluded: readonly GameId[],
  goal: Goal | null,
) {
  const [turn, finish] = useTurn(savedAt);
  const key = JSON.stringify([characterId, excluded, goal]);
  const [loaded, setLoaded] = useState(() => recall<Loaded>("next", key));
  const [failure, setFailure] = useState<ApiFailure | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: nový save znamená nový výpočet
  useEffect(() => {
    let active = true;
    const load = async (fights: boolean) => {
      const [advice, measurements] = await Promise.all([
        get<"GET /api/advice/next">("/api/advice/next", {
          character: characterId,
          exclude: excluded,
          ...(fights && { fights: "1" }),
          ...(goal && { goal: JSON.stringify(goal) }),
        }),
        get<"GET /api/measurements">("/api/measurements", { character: characterId }),
      ]);
      if (!active) return;
      setFailure(advice.ok ? null : advice.error);
      if (advice.ok) {
        const next = { ...advice.data, measurements: measurements.ok ? measurements.data : [] };
        setLoaded(next);
        if (fights) remember("next", key, next);
      }
    };
    const start = async () => {
      if (!loaded) await load(false);
      if (active) await load(true);
      if (active) finish(turn);
    };
    start();
    return () => {
      active = false;
    };
  }, [characterId, turn, excluded, goal]);

  return { loaded, failure };
}

/** Co vydrží bez dozoru. Souboje se i tady doplní až po skillech. */
export function useUnattended(
  { characterId, savedAt }: GameState,
  excluded: readonly GameId[],
  goal: Goal | null,
  hours: number | null,
) {
  const [turn, finish] = useTurn(savedAt);
  const key = JSON.stringify([characterId, excluded, goal, hours]);
  const [advice, setAdvice] = useState(() => recall<UnattendedAdvice>("unattended", key));
  const [failure, setFailure] = useState<ApiFailure | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: nový save znamená nový výpočet
  useEffect(() => {
    if (hours === null) return;
    let active = true;
    const load = async (fights: boolean) => {
      const result = await get<"GET /api/advice/unattended">("/api/advice/unattended", {
        character: characterId,
        hours: String(hours),
        exclude: excluded,
        ...(fights && { fights: "1" }),
        ...(goal && { goal: JSON.stringify(goal) }),
      });
      if (!active) return;
      setFailure(result.ok ? null : result.error);
      if (!result.ok) return;
      setAdvice(result.data);
      if (fights) remember("unattended", key, result.data);
    };
    const start = async () => {
      if (!advice) await load(false);
      if (active) await load(true);
      if (active) finish(turn);
    };
    start();
    return () => {
      active = false;
    };
  }, [characterId, turn, excluded, goal, hours]);

  return { advice, failure };
}

const excludedKey = (characterId: string): string => `excluded-skills:${characterId}`;

/** Vyřazené skilly si prohlížeč pamatuje pro každou postavu zvlášť. */
export function useExcludedSkills(characterId: string): [GameId[], (skills: GameId[]) => void] {
  const key = excludedKey(characterId);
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

export const readExcludedSkills = (characterId: string): GameId[] =>
  readSkills(excludedKey(characterId));

function readSkills(key: string): GameId[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored.filter((id): id is GameId => typeof id === "string" && id.includes(":"));
  } catch {
    return [];
  }
}
