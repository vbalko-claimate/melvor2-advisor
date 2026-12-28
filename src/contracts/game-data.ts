import type { GameId, Quantity } from "./common.js";

/** Normalizovaná herní data z instalace uživatele. */
export interface GameData {
  /** Otisk zdroje, slouží jako klíč cache. */
  sourceFingerprint: string;
  items: ReadonlyMap<GameId, Item>;
  recipes: ReadonlyMap<GameId, Recipe>;
  enemies: ReadonlyMap<GameId, Enemy>;
  setBonuses: SetBonus[];
}

export interface Item {
  id: GameId;
  name: string;
  sellsFor: Quantity | null;
  equipment: EquipmentInfo | null;
}

export interface EquipmentInfo {
  type: GameId;
  /** Další sloty, které předmět zabere. */
  occupiesSlots: GameId[];
  requirements: Requirement[];
  stats: Quantity[];
  modifiers: Modifier[];
  weaponType: GameId | null;
}

export type RecipeKind =
  | "woodcutting"
  | "mining"
  | "fishing"
  | "artisan"
  | "cooking"
  | "firemaking"
  | "thieving"
  | "herblore";

export interface Recipe {
  id: GameId;
  name: string;
  skill: GameId;
  kind: RecipeKind;
  baseExperience: number;
  /** U pevného intervalu platí min = max. */
  intervalMs: { min: number; max: number };
  /** Počet kroků na jedno dokončení, výchozí hodnota je 1. */
  steps: number;
  ingredients: Quantity[];
  products: Product[];
  requirements: Requirement[];
  /** Zdraví uzlu, např. stromu. Null, pokud se nepoužívá. */
  nodeHealth: number | null;
}

export interface Product {
  item: GameId;
  minQuantity: number;
  maxQuantity: number;
  /** Pravděpodobnost v rozsahu 0–1. */
  chance: number;
}

export interface Enemy {
  id: GameId;
  name: string;
  levels: Quantity[];
  stats: Quantity[];
  element: GameId;
  drops: Product[];
}

export interface SetBonus {
  id: GameId;
  items: GameId[];
  tiers: { itemCount: number; modifiers: Modifier[] }[];
}

export type Requirement =
  | { type: "level"; skill: GameId; level: number }
  | { type: "shopPurchase"; purchase: GameId }
  | { type: "masteryGuildRank"; skill: GameId; rank: GameId }
  | { type: "questComplete"; quest: GameId }
  | { type: "itemEquipped"; item: GameId }
  /** Typ, který appka zatím neumí. Vyhodnotí se jako `unknown`. */
  | { type: "unsupported"; sourceType: string };

export interface Modifier {
  /** Dvojice `StatsType` a `Name` ze zdrojových dat. */
  stat: { type: GameId; name: string };
  /** Procenta jako zlomek: 0.1 znamená 10 %. */
  value: number;
  /** Na co bonus platí. Prázdné pole znamená vše v rámci statu. */
  scope: GameId[];
  /** True, pokud má podmínku nebo škálování, které appka neumí. */
  unsupportedCondition: boolean;
}
