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
  /** Techniky z Agility. Mají vlastní křivku levelů. */
  techniques: SkillState[];
  /** Odemčené uzly astrologie. */
  astrologyNodes: GameId[];
  /** Nasbírané poznatky v souhvězdích. */
  constellations: { id: GameId; knowledge: number }[];
  /**
   * Úkoly mastery guild, které hra sama označuje jako hotové. Úkoly s podmínkou
   * jsou tu všechny, jejich splnění se počítá ze stavu.
   */
  completedGuildTasks: GameId[];
  /** Nasazená rybářská návnada. */
  bait: GameId | null;
  /** Připravené jídlo podle skillu nebo boje. */
  food: { entity: GameId; item: GameId }[];
  /** Zapnuté modlitby. */
  prayers: GameId[];
  /** Zvolený postoj podle typu zbraně. */
  stances: { weaponType: GameId; stance: GameId }[];
  /** Kouzlo připravené k boji. Null bez kouzelné zbraně. */
  spell: GameId | null;
  /** Úkoly od slayer masterů. Každý master drží nejvýš jeden. */
  slayerTasks: SlayerTask[];
  /** Questy, které hra opravdu nabízí. Rozpracované questy z dat tu chybí. */
  quests: QuestProgress[];
  /** Oheň z Firemakingu. Null, když v savu chybí. */
  bonfireLit: boolean | null;
  statistics: SkillStatistics[];
  /** Deník a výbava ke každému zvířeti v Huntingu. */
  hunting: HuntedAnimal[];
  /** Vlastní záhony. */
  farmPlots: FarmPlot[];
  /** Vlastní pozemky v Ranchingu, i ty prázdné. */
  ranchLands: RanchLand[];
  /** Opravy výpočtu naučené z měření. Ze savu nepocházejí, doplní je server. */
  corrections: Correction[];
  /** Null, pokud nic neběží nebo se akci nepodařilo určit. */
  activeAction: ActiveAction | null;
  /** Části, které se nepodařilo přečíst. Prázdné pole znamená úplné čtení. */
  diagnostics: Diagnostic[];
}

export interface QuestProgress {
  quest: GameId;
  status: "waiting" | "active" | "complete";
  steps: { id: string; done: boolean; tasks: QuestTaskProgress[] }[];
}

export interface QuestTaskProgress {
  id: string;
  done: boolean;
  goals: { id: string; progress: number; done: boolean }[];
}

export interface SlayerTask {
  master: GameId;
  enemy: GameId;
  killed: number;
  total: number;
  /** Master, kterého má hráč zrovna vybraného. */
  active: boolean;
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
  /** Kusy, které se spotřebují, jsou mimo banku. */
  quantity: number;
}

export interface ActiveAction {
  entity: GameId;
  /** Název zobrazený ve hře. */
  name: string;
  /** Null, dokud se název nedohledá v herních datech. */
  recipe: GameId | null;
}

export interface HuntedAnimal {
  animal: GameId;
  /** Level v deníku zvířete. */
  journalLevel: number;
  /** Vybraná past. */
  trap: GameId | null;
  usesBait: boolean;
}

export interface FarmPlot {
  plot: GameId;
  /** Co na záhonu roste nebo dozrálo. U prázdného naposledy vybraná plodina. */
  crop: GameId | null;
  status: "empty" | "growing" | "ready";
  /** Kdy plodina dozraje. Jen u rostoucí. */
  readyAt: IsoDateTime | null;
}

export interface RanchLand {
  land: GameId;
  enclosure: GameId | null;
  animals: OwnedAnimal[];
}

export interface OwnedAnimal {
  animal: GameId;
  variant: GameId;
}

/** O kolik se skutečné XP za hodinu liší od výpočtu. */
export interface Correction {
  skill: GameId;
  /** Null platí pro všechny akce skillu bez vlastní opravy. */
  recipe: GameId | null;
  factor: number;
  /** Z kolika dokončených akcí oprava vychází. */
  completions: number;
}
