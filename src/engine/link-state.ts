import type { Diagnostic, GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";

/** Doplní do stavu recept běžící akce a ohlásí předměty, které herní data neznají. */
export function linkState(state: GameState, data: GameData): GameState {
  const { activeAction } = state;
  const unknown = new Set(itemIds(state).filter((id) => !data.items.has(id)));
  const diagnostics = [...unknown].map(
    (id): Diagnostic => ({
      severity: "warning",
      code: "UNKNOWN_GAME_ID",
      path: id,
      message: "Předmět není v herních datech.",
    }),
  );
  return {
    ...state,
    activeAction: activeAction && {
      ...activeAction,
      recipe: findRecipeId(data, activeAction.entity, activeAction.name),
    },
    diagnostics: [...state.diagnostics, ...diagnostics],
  };
}

/** Save uvádí jen zobrazovaný název. Nejednoznačný název zůstane bez receptu. */
function findRecipeId(data: GameData, skill: GameId, name: string): GameId | null {
  const matches = [...(data.recipes.get(skill)?.values() ?? [])].filter((r) => r.name === name);
  return matches.length === 1 ? (matches[0]?.id ?? null) : null;
}

function itemIds(state: GameState): GameId[] {
  return [
    ...state.bank.map(({ id }) => id),
    ...[state.equipment, ...state.loadouts.map(({ equipment }) => equipment)]
      .flat()
      .flatMap(({ item }) => item ?? []),
    ...state.toolbelts
      .flatMap(({ slots, loadouts }) => [slots, ...loadouts.map((loadout) => loadout.slots)])
      .flat()
      .flatMap(({ item }) => item ?? []),
  ];
}
