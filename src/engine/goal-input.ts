import type { Goal } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";

const isId = (value: unknown): value is GameId => typeof value === "string" && value.includes(":");
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;

/** Ověří tvar cíle z dotazu nebo z úložiště prohlížeče. Neznámé klíče zahodí. */
export function parseGoal(value: unknown): Goal | null {
  if (typeof value !== "object" || value === null) return null;
  const { type, skill, level, item, quantity, dungeon, quest, enemy, recipe } = value as Record<
    string,
    unknown
  >;
  switch (type) {
    case "level":
      return isId(skill) && isCount(level) ? { type, skill, level } : null;
    case "item":
      return isId(item) && isCount(quantity) ? { type, item, quantity } : null;
    case "dungeon":
      return isId(dungeon) ? { type, dungeon } : null;
    case "quest":
      return isId(quest) ? { type, quest } : null;
    case "enemy":
    case "slayerTask":
      return isId(enemy) ? { type, enemy } : null;
    case "action":
      return isId(skill) && isId(recipe) ? { type, skill, recipe } : null;
    default:
      return null;
  }
}
