import { useCallback, useEffect, useState } from "react";
import type { ApiRoutes, CharacterSummary, ServerEvent } from "../contracts/api.js";
import type { GameState } from "../contracts/game-state.js";
import { type ApiFailure, get } from "./api.js";

const RETRY_MS = 3000;

export type Items = ApiRoutes["GET /api/items"];

export interface CharacterView {
  characters: CharacterSummary[];
  state: GameState | null;
  items: Items | null;
  /** Proč nejde načíst stav. */
  failure: ApiFailure | null;
  /** Proč může být zobrazený stav zastaralý. */
  staleReason: string | null;
  select(characterId: string): void;
}

/** Načte postavu a drží ji aktuální podle událostí ze serveru. */
export function useCharacter(): CharacterView {
  const [characters, setCharacters] = useState<CharacterSummary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [state, setState] = useState<GameState | null>(null);
  const [items, setItems] = useState<Items | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [staleReason, setStaleReason] = useState<string | null>(null);

  // Dokud není vybraná postava, zkouší se seznam načíst znovu.
  useEffect(() => {
    if (selected) return;
    let active = true;
    let timer: number | undefined;
    const load = async () => {
      const result = await get<"GET /api/characters">("/api/characters");
      if (!active) return;
      const first = result.ok ? result.data[0] : undefined;
      if (result.ok && first) {
        setCharacters(result.data);
        setSelected(first.characterId);
        return;
      }
      setFailure(result.ok ? null : result.error);
      timer = window.setTimeout(load, RETRY_MS);
    };
    load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [selected]);

  useEffect(() => {
    if (!selected) return;
    let active = true;
    const loadState = async () => {
      const result = await get<"GET /api/state">("/api/state", { character: selected });
      if (!active) return;
      if (result.ok) setState(result.data);
      setFailure(result.ok ? null : result.error);
    };
    const loadItems = async () => {
      const result = await get<"GET /api/items">("/api/items");
      if (active && result.ok) setItems(result.data);
    };
    const events = new EventSource(`/api/events?${new URLSearchParams({ character: selected })}`);
    events.onopen = loadItems;
    events.onmessage = ({ data }: MessageEvent<string>) => {
      const event = JSON.parse(data) as ServerEvent;
      setStaleReason(event.type === "state-stale" ? event.reason : null);
      loadState();
    };
    // Prohlížeč se připojuje znovu sám.
    events.onerror = () => setStaleReason("Server rádce neodpovídá.");
    return () => {
      active = false;
      events.close();
    };
  }, [selected]);

  const select = useCallback((characterId: string) => {
    setState(null);
    setStaleReason(null);
    setSelected(characterId);
  }, []);

  return { characters, state, items, failure, staleReason, select };
}
