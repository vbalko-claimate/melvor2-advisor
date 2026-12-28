import type { Diagnostic, GameId, Quantity } from "./common.js";

/** Normalizovaná herní data z instalace uživatele. */
export interface GameData {
  /** Otisk zdroje, slouží jako klíč cache. */
  sourceFingerprint: string;
  items: ReadonlyMap<GameId, Item>;
  /**
   * Recepty podle skillu a pak podle ID. Samotné ID nestačí: například `Sapphire`
   * existuje v Mining i Crafting. Skill bez modelu v mapě chybí.
   */
  recipes: ReadonlyMap<GameId, ReadonlyMap<GameId, Recipe>>;
  enemies: ReadonlyMap<GameId, Enemy>;
  setBonuses: SetBonus[];
  /** Objekty, které se nepodařilo převést. */
  diagnostics: Diagnostic[];
}

export interface Item {
  id: GameId;
  name: string;
  sellsFor: Quantity | null;
  equipment: EquipmentInfo | null;
  tool: ToolInfo | null;
}

export interface EquipmentInfo {
  type: GameId;
  /** Další sloty, které předmět zabere. */
  occupiesSlots: GameId[];
  requirements: Requirement[];
  stats: Quantity[];
  bonuses: Bonuses;
  weaponType: GameId | null;
  /** Druh munice, kterou předmět je. */
  ammoType: GameId | null;
  /** Druh munice, kterou zbraň potřebuje. */
  requiredAmmoType: GameId | null;
}

/** Předmět do toolbeltu. */
export interface ToolInfo {
  type: GameId;
  requirements: Requirement[];
  bonuses: Bonuses;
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
  /** U pevného intervalu platí min = max. U Herblore jde o součet fází. */
  intervalMs: { min: number; max: number };
  /** Počet kroků na jedno dokončení. Null, pokud ho data neuvádějí. */
  steps: number | null;
  ingredients: Quantity[];
  products: Product[];
  currencyRewards: CurrencyReward[];
  requirements: Requirement[];
  /** Zdraví uzlu, např. stromu. Null, pokud se nepoužívá. */
  nodeHealth: number | null;
}

export interface Product {
  item: GameId;
  minQuantity: number;
  maxQuantity: number;
  /** Pravděpodobnost v rozsahu 0–1. U tabulky dropů už zahrnuje váhu. */
  chance: number;
  /** `hit` = při každém zásahu, `completion` = při dokončení akce nebo zabití. */
  trigger: "hit" | "completion";
}

export interface CurrencyReward {
  currency: GameId;
  minQuantity: number;
  maxQuantity: number;
  chance: number;
}

export interface Enemy {
  id: GameId;
  name: string;
  levels: Quantity[];
  stats: Quantity[];
  damageType: GameId;
  element: GameId;
  requirements: Requirement[];
  drops: Product[];
  currencyRewards: CurrencyReward[];
}

export interface SetBonus {
  id: GameId;
  items: GameId[];
  tiers: { itemCount: number; bonuses: Bonuses }[];
}

export type Requirement =
  | { type: "level"; skill: GameId; level: number }
  | { type: "shopPurchase"; purchase: GameId; amount: number }
  | { type: "masteryGuildRank"; skill: GameId; rank: GameId }
  | { type: "toolEquipped"; skill: GameId; item: GameId }
  /** Typ, který appka zatím neumí. Vyhodnotí se jako `unknown`. */
  | { type: "unsupported"; sourceType: string };

export interface Bonuses {
  modifiers: Modifier[];
  /** Počet bojových efektů, které appka neumí započítat. */
  unsupportedEffects: number;
}

export interface Modifier {
  /** Dvojice `StatsType` a `Name`. U globálního bonusu je `type` null a `name` skupina statů. */
  stat: { type: GameId | null; name: string };
  /** Hodnota ze zdroje. Procenta bývají zlomek: 0.1 znamená 10 %. */
  value: number;
  /** Komponenta, na kterou bonus působí. */
  target: { entity: GameId; component: string } | null;
  /** Další zúžení, např. `{ dimension: "Recipe", id: "MelvorBase:OakTree" }`. */
  scope: { dimension: string; id: GameId }[];
  /** True, pokud má podmínku nebo škálování, které appka neumí. */
  unsupportedCondition: boolean;
}

export type GameDataResult = { ok: true; data: GameData } | { ok: false; error: GameDataError };

export interface GameDataError {
  code: "NOT_FOUND" | "ACCESS_DENIED" | "UNSUPPORTED_PACKAGE" | "INVALID_DATA";
  message: string;
}
