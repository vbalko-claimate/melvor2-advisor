import type { Diagnostic, GameId, IsoDateTime, Quantity } from "./common.js";

/** Stav postavy, se kterým pracuje zbytek appky. */
export interface GameState {
  characterId: string;
  characterName: string;
  saveVersion: number;
  /** Čas uložení zapsaný v savu. */
  savedAt: IsoDateTime;
  /** Celkový level podle hry, slouží i ke kontrole převodu XP. */
  totalLevel: number;
  skills: SkillState[];
  currencies: Quantity[];
  /** Předměty ze všech záložek banky. */
  bank: BankItem[];
  /** Názvy záložek banky v pořadí ze hry. */
  bankTabs: string[];
  equipment: EquippedItem[];
  loadouts: Loadout[];
  toolbelts: Toolbelt[];
  shopPurchases: Quantity[];
  /** Odemčení peti. */
  pets: GameId[];
  /** Techniky z Agility. Level počítá se stejnou křivkou jako skilly, což ověřené není. */
  techniques: SkillState[];
  /** Odemčené uzly astrologie. */
  astrologyNodes: GameId[];
  /** Splněné úkoly mastery guild, které hra sama označuje jako hotové. */
  completedGuildTasks: GameId[];
  /** Nasazená rybářská návnada. */
  bait: GameId | null;
  /** Připravené jídlo podle skillu nebo boje. */
  food: { entity: GameId; item: GameId }[];
  /** Zapnuté modlitby. */
  prayers: GameId[];
  /** Oheň z Firemakingu. Null, pokud to ze savu nejde určit. */
  bonfireLit: boolean | null;
  statistics: SkillStatistics[];
  /** Null, pokud nic neběží nebo se akci nepodařilo určit. */
  activeAction: ActiveAction | null;
  /** Části, které se nepodařilo přečíst. Prázdné pole znamená úplné čtení. */
  diagnostics: Diagnostic[];
}

/** Součty, které si hra vede od začátku postavy. */
export interface SkillStatistics {
  /** Skill nebo jiná část hry, např. banka. */
  skill: GameId;
  /** Čas strávený skillem včetně offline postupu, bez pauz. */
  timeSpentMs: number;
  /** `object` je předmět, trať apod. Null u součtu za celý skill. */
  values: { statistic: GameId; object: GameId | null; value: number }[];
}

export interface SkillState {
  id: GameId;
  experience: number;
  /** Null, pokud level nejde spolehlivě určit. */
  level: number | null;
}

export interface BankItem extends Quantity {
  /** Index do `bankTabs`. */
  tab: number;
}

export interface EquippedItem {
  slot: GameId;
  /** Null u prázdného slotu. */
  item: GameId | null;
  quantity: number;
  /** Slot obsazený předmětem z jiného slotu, např. munice u bumerangu. */
  occupiedByOtherSlot: boolean;
}

export interface Loadout {
  id: GameId;
  equipment: EquippedItem[];
}

export interface Toolbelt {
  skill: GameId;
  slots: ToolbeltSlot[];
  /** Obsah toolbeltu v uložených sestavách. Používá ho jen boj. */
  loadouts: { id: GameId; slots: ToolbeltSlot[] }[];
}

export interface ToolbeltSlot {
  slot: GameId;
  item: GameId | null;
}

export interface ActiveAction {
  entity: GameId;
  /** Název zobrazený ve hře. */
  name: string;
  /** Null, dokud se název nedohledá v herních datech. */
  recipe: GameId | null;
}
