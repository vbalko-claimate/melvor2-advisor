import type { Diagnostic, GameId, IsoDateTime, Quantity } from "./common.js";

/** Stav postavy, se kterým pracuje zbytek appky. */
export interface GameState {
  characterId: string;
  characterName: string;
  saveVersion: number;
  /** Čas změny souboru se savem. */
  savedAt: IsoDateTime;
  skills: SkillState[];
  currencies: Quantity[];
  bank: Quantity[];
  equipment: EquippedItem[];
  loadouts: Loadout[];
  toolbelts: Toolbelt[];
  /** Null, pokud nic neběží nebo se akci nepodařilo určit. */
  activeAction: ActiveAction | null;
  /** Části, které se nepodařilo přečíst. Prázdné pole znamená úplné čtení. */
  diagnostics: Diagnostic[];
}

export interface SkillState {
  id: GameId;
  experience: number;
  /** Null, dokud není ověřený převod XP na level. */
  level: number | null;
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
  slots: { slot: GameId; item: GameId | null }[];
}

export interface ActiveAction {
  entity: GameId;
  /** Null, pokud je známý jen skill. */
  recipe: GameId | null;
}
