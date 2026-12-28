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
  shopPurchases: ReadonlyMap<GameId, BonusSource>;
  pets: ReadonlyMap<GameId, BonusSource>;
  astrologyNodes: ReadonlyMap<GameId, BonusSource>;
  prayers: ReadonlyMap<GameId, BonusSource>;
  /** Rozptýlení v Thievingu. Platí ve své lokaci, jakmile jsou splněné požadavky. */
  distractions: Distraction[];
  /** Mastery guild podle skillu. */
  guilds: ReadonlyMap<GameId, Guild>;
  /** Objekty, které se nepodařilo převést. */
  diagnostics: Diagnostic[];
}

export interface Item {
  id: GameId;
  name: string;
  sellsFor: Quantity | null;
  equipment: EquipmentInfo | null;
  tool: ToolInfo | null;
  /** Bonusy rybářské návnady. */
  bait: Bonuses | null;
  /** Bonusy připraveného jídla. */
  food: Bonuses | null;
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
  /** Používáním se spotřebuje. */
  consumable: boolean;
}

export type RecipeKind =
  | "woodcutting"
  | "mining"
  | "fishing"
  | "artisan"
  | "cooking"
  | "firemaking"
  | "thieving"
  | "herblore"
  | "agility"
  | "astrology";

export interface Recipe {
  id: GameId;
  name: string;
  skill: GameId;
  kind: RecipeKind;
  /** Kategorie a lokace, na které se můžou vázat bonusy. */
  category: GameId | null;
  subcategory: GameId | null;
  location: GameId | null;
  baseExperience: number;
  /** U pevného intervalu platí min = max. U Herblore jde o součet fází. */
  intervalMs: { min: number; max: number };
  /** Počet kroků na jedno dokončení, u Thievingu počet fází. Null, pokud ho data neuvádějí. */
  steps: number | null;
  ingredients: Quantity[];
  products: Product[];
  currencyRewards: CurrencyReward[];
  requirements: Requirement[];
  /** Zdraví uzlu, např. stromu. Null, pokud se nepoužívá. */
  nodeHealth: number | null;
  /** Obtížnost vaření nebo ostražitost (Perception) oběti. Null u ostatních skillů. */
  difficulty: number | null;
  /** Překážky na trase. Prázdné mimo Agility. */
  obstacles: Obstacle[];
}

export interface Obstacle {
  technique: GameId | null;
  difficulty: number;
  /** Past má vlastní šanci na úspěch, kterou appka nezná. */
  isTrap: boolean;
}

export interface Product {
  item: GameId;
  minQuantity: number;
  maxQuantity: number;
  /** Pravděpodobnost v rozsahu 0–1. U tabulky dropů už zahrnuje váhu. */
  chance: number;
  /** `hit` = při každém zásahu, `completion` = při dokončení akce nebo zabití. */
  trigger: "hit" | "completion";
  group: ProductGroup;
}

/** Podle skupiny se pozná, které bonusy na kořist působí. */
export type ProductGroup = "main" | "random" | "special" | "junk" | "common" | "rare";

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
  name: string;
  items: GameId[];
  tiers: { itemCount: number; bonuses: Bonuses }[];
}

export interface BonusSource {
  id: GameId;
  name: string;
  bonuses: Bonuses;
}

export interface Distraction extends BonusSource {
  location: GameId;
  requirements: Requirement[];
}

export interface Guild {
  tasks: GuildTask[];
  /** Vzestupně podle `pointShare`. */
  ranks: { id: GameId; name: string; pointShare: number }[];
  bonuses: { rank: GameId; name: string; bonuses: Bonuses }[];
}

export interface GuildTask {
  id: GameId;
  points: number;
  /** Null u úkolů s vlastním počítadlem, jejichž splnění uvádí save. */
  condition: GuildCondition | null;
}

/** `object` je předmět, trať, událost apod., ke kterému se statistika vede. */
export interface StatisticCondition {
  type: "statistic";
  statistic: GameId;
  object: GameId | null;
  value: number;
}

export type GuildCondition =
  | { type: "level"; skill: GameId; level: number }
  | StatisticCondition
  | { type: "astrologyNodes"; nodes: GameId[]; count: number }
  | { type: "pet"; skill: GameId }
  | { type: "unsupported"; sourceType: string };

export type Requirement =
  | { type: "level"; skill: GameId; level: number }
  | { type: "shopPurchase"; purchase: GameId; amount: number }
  | { type: "masteryGuildRank"; skill: GameId; rank: GameId }
  | { type: "toolEquipped"; skill: GameId; item: GameId }
  | StatisticCondition
  /** Seznam s příznakem `IsOr`. Jistý je výsledek, jen když se všechny možnosti shodnou. */
  | { type: "anyOf"; options: Requirement[] }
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
  /** Skill, jehož úrovní se hodnota násobí. Null u pevné hodnoty. */
  perLevelOf: GameId | null;
  /** True, pokud má podmínku nebo škálování, které appka neumí. */
  unsupportedCondition: boolean;
}

export type GameDataResult = { ok: true; data: GameData } | { ok: false; error: GameDataError };

export interface GameDataError {
  code: "NOT_FOUND" | "ACCESS_DENIED" | "UNSUPPORTED_PACKAGE" | "INVALID_DATA";
  message: string;
}
