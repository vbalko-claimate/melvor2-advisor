import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";

/** Kolik má hráč čeho v bance, nasazeném vybavení i uložených sestavách. */
export function ownedQuantities(state: GameState): Map<GameId, number> {
  const quantity = new Map<GameId, number>();
  for (const { id, quantity: count } of state.bank) {
    quantity.set(id, (quantity.get(id) ?? 0) + count);
  }
  // Tentýž kus může být ve více sestavách, proto se z nich bere jen největší množství.
  const worn = new Map<GameId, number>();
  for (const list of [state.equipment, ...state.loadouts.map(({ equipment }) => equipment)]) {
    for (const { item, quantity: count, occupiedByOtherSlot } of list) {
      if (item && !occupiedByOtherSlot) worn.set(item, Math.max(worn.get(item) ?? 0, count, 1));
    }
  }
  for (const [id, count] of worn) quantity.set(id, (quantity.get(id) ?? 0) + count);
  return quantity;
}
