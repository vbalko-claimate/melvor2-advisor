import { useEffect, useState } from "react";
import type { Measurement, SkillAdvice, SkillCoverage, SkillMetric } from "../contracts/advice.js";
import type { ApiRoutes } from "../contracts/api.js";
import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";
import { type ApiFailure, get } from "./api.js";

interface Loaded {
  advice: SkillAdvice;
  measurements: Measurement[];
}

const NOTHING: SkillCoverage = { supported: [], passive: [], unsupported: [] };

export function useSkillCoverage(): SkillCoverage {
  const [coverage, setCoverage] = useState(NOTHING);
  useEffect(() => {
    let active = true;
    get<"GET /api/advice/skills">("/api/advice/skills").then((result) => {
      if (active && result.ok) setCoverage(result.data);
    });
    return () => {
      active = false;
    };
  }, []);
  return coverage;
}

/** Doporučení pro skill. Přepočítá se s každým novým savem. */
export function useSkillAdvice(state: GameState, skill: GameId | null, metric: SkillMetric) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<{ skill: GameId; error: ApiFailure } | null>(null);
  const { characterId, savedAt } = state;

  // biome-ignore lint/correctness/useExhaustiveDependencies: nový save znamená nový výpočet
  useEffect(() => {
    if (!skill) return;
    let active = true;
    const load = async () => {
      const [advice, measurements] = await Promise.all([
        get<"GET /api/advice/skill">("/api/advice/skill", {
          character: characterId,
          skill,
          metric,
        }),
        get<"GET /api/measurements">("/api/measurements", { character: characterId, skill }),
      ]);
      if (!active) return;
      setFailure(advice.ok ? null : { skill, error: advice.error });
      if (advice.ok) {
        setLoaded({ advice: advice.data, measurements: measurements.ok ? measurements.data : [] });
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [characterId, savedAt, skill, metric]);

  const current = loaded?.advice.skill === skill && loaded.advice.metric === metric;
  return {
    loaded: current ? loaded : null,
    failure: failure?.skill === skill ? failure.error : null,
  };
}

/** Přehled skillu, který roste na pozadí. Při změně intervalu sklizně zůstává vidět předchozí. */
export function usePassiveAdvice(state: GameState, skill: GameId, visitHours: number | null) {
  const [advice, setAdvice] = useState<ApiRoutes["GET /api/advice/passive"] | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const { characterId, savedAt } = state;

  // biome-ignore lint/correctness/useExhaustiveDependencies: nový save znamená nový výpočet
  useEffect(() => {
    let active = true;
    const query = {
      character: characterId,
      skill,
      ...(visitHours && { visitHours: String(visitHours) }),
    };
    get<"GET /api/advice/passive">("/api/advice/passive", query).then((result) => {
      if (!active) return;
      setFailure(result.ok ? null : result.error);
      if (result.ok) setAdvice(result.data);
    });
    return () => {
      active = false;
    };
  }, [characterId, savedAt, skill, visitHours]);

  return { advice, failure };
}
