import { useEffect, useState } from "react";
import type { ApiRoutes, EnemySummary } from "../contracts/api.js";
import type { GameState } from "../contracts/game-state.js";
import { type ApiFailure, get } from "./api.js";
import { recall, remember } from "./remember.js";

/** Výpočet trvá vteřiny, proto se s každým savem neopakuje. */
const REFRESH_MS = 5 * 60_000;

type CombatPath = "/api/advice/gear" | "/api/advice/upgrades" | "/api/advice/enemies";

/** Save, ze kterého se počítá. Posune se po pěti minutách, po převléknutí nebo na přání. */
export function useSnapshot({ characterId, savedAt, equipment }: GameState) {
  const worn = equipment.map(({ item }) => item).join();
  const [{ snapshot, wornThen }, setSnapshot] = useState(
    () =>
      recall<{ snapshot: string; wornThen: string }>("snapshot", characterId) ?? {
        snapshot: savedAt,
        wornThen: worn,
      },
  );
  useEffect(
    () => remember("snapshot", characterId, { snapshot, wornThen }),
    [characterId, snapshot, wornThen],
  );
  useEffect(() => {
    const old = Date.parse(savedAt) - Date.parse(snapshot) >= REFRESH_MS;
    if (old || worn !== wornThen) setSnapshot({ snapshot: savedAt, wornThen: worn });
  }, [savedAt, snapshot, worn, wornThen]);
  const refresh = () => setSnapshot({ snapshot: savedAt, wornThen: worn });
  return { snapshot, outdated: snapshot !== savedAt, refresh };
}

/** Výsledek výpočtu boje. Bez parametrů nic nenačítá. */
export function useCombat<P extends CombatPath>(
  path: P,
  characterId: string,
  snapshot: string,
  parameters: Record<string, string> | null,
) {
  type Data = ApiRoutes[`GET ${P}`];
  const query = parameters && JSON.stringify(parameters);
  const [loaded, setLoaded] = useState<{ query: string; data: Data } | null>(null);
  const [failure, setFailure] = useState<{ query: string; error: ApiFailure } | null>(null);

  useEffect(() => {
    if (!query) return;
    const key = `${characterId} ${snapshot} ${query}`;
    const known = recall<Data>(path, key);
    if (known) {
      setFailure(null);
      setLoaded({ query, data: known });
      return;
    }
    const request = new AbortController();
    const load = async () => {
      const own = { ...JSON.parse(query), character: characterId };
      const result = await get<`GET ${P}`>(path as never, own, request.signal);
      if (request.signal.aborted) return;
      setFailure(result.ok ? null : { query, error: result.error });
      if (!result.ok) return;
      setLoaded({ query, data: result.data });
      remember(path, key, result.data);
    };
    load();
    return () => request.abort();
  }, [path, characterId, snapshot, query]);

  return {
    data: loaded?.query === query ? loaded.data : null,
    failure: failure?.query === query ? failure.error : null,
  };
}

/** Skupina nepřátel bez vlastní oblasti. */
export const IN_DUNGEON = "Jen v dungeonu";

export const toOption = ({ id, name, area }: EnemySummary) => ({ id, name, group: area });

export function useEnemies(): EnemySummary[] {
  const [enemies, setEnemies] = useState<EnemySummary[]>([]);
  useEffect(() => {
    let active = true;
    get<"GET /api/enemies">("/api/enemies").then((result) => {
      if (active && result.ok) setEnemies(result.data);
    });
    return () => {
      active = false;
    };
  }, []);
  return enemies;
}
