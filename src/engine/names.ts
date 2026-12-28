import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";

/** `MelvorBase:GoldPieces` → `Gold Pieces`. Pro věci, které v datech název nemají. */
export const plainName = (id: GameId): string =>
  id.slice(id.indexOf(":") + 1).replace(/([a-z])([A-Z0-9])/g, "$1 $2");

export const itemName = (id: GameId, data: GameData): string =>
  data.items.get(id)?.name ?? plainName(id);

export const enemyName = (id: GameId, data: GameData): string =>
  data.enemies.get(id)?.name ?? plainName(id);
