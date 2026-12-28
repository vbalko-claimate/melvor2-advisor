import type { Supplies } from "../contracts/advice.js";
import type { Quantity } from "../contracts/common.js";
import type { Recipe } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import type { RecipeBonuses } from "./bonuses.js";
import { clamp } from "./numbers.js";
import type { Pace } from "./pace.js";

/** Průměrná spotřeba na jedno dokončení po započtení úspor. */
export function averageCost(
  recipe: Recipe,
  bonuses: RecipeBonuses,
  { hitsPerCompletion }: Pace,
): Quantity[] {
  const price = Math.max(0, 1 + bonuses.sum("PercentIngredientCost"));
  const kept = clamp(bonuses.sum("PreservationChance"));
  // Každý pokus stojí past i návnadu. Zachovat jde jen past.
  if (recipe.hunt) {
    const bait = recipe.hunt.bait?.item;
    return recipe.ingredients.map(({ id, quantity }) => ({
      id,
      quantity: quantity * hitsPerCompletion * (id === bait ? 1 : 1 - kept),
    }));
  }
  return recipe.ingredients.map(({ id, quantity }) => ({
    id,
    quantity: quantity * price * (1 - kept),
  }));
}

/** Zásoby v bance. Null u akcí bez surovin. */
export function suppliesFor(
  recipe: Recipe,
  cost: readonly Quantity[],
  msPerCompletion: number,
  state: GameState,
): Supplies | null {
  if (recipe.ingredients.length === 0) return null;
  const owned = new Map(
    [...state.currencies, ...state.bank].map(({ id, quantity }) => [id, quantity]),
  );
  const missing = recipe.ingredients.flatMap(({ id, quantity }) => {
    const shortage = quantity - (owned.get(id) ?? 0);
    return shortage > 0 ? [{ id, quantity: shortage }] : [];
  });
  if (missing.length > 0) return { missing, lastsForMs: 0 };
  const completions = cost
    .filter(({ quantity }) => quantity > 0)
    .map(({ id, quantity }) => (owned.get(id) ?? 0) / quantity);
  // Bez spotřeby vystačí zásoby napořád; Infinity by JSON nepřenesl.
  const lastsForMs = Math.min(
    Number.MAX_SAFE_INTEGER,
    ...completions.map((n) => n * msPerCompletion),
  );
  return { missing, lastsForMs };
}
