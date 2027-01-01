import type { Diagnostic, DurationMs, GameId, Quantity } from "./common.js";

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
  /** Předměty, které jde koupit nebo vyrobit upgradem z jiných. */
  offers: ItemOffer[];
  /** Truhly a skilly bez modelu. Říkají jen odkud předmět je, ne jak dlouho to trvá. */
  origins: ItemOrigin[];
  dungeons: ReadonlyMap<GameId, Dungeon>;
  quests: ReadonlyMap<GameId, Quest>;
  pets: ReadonlyMap<GameId, BonusSource>;
  astrologyNodes: ReadonlyMap<GameId, AstrologyNode>;
  constellations: ReadonlyMap<GameId, Constellation>;
  prayers: ReadonlyMap<GameId, Prayer>;
  /** Techniky Agility. Bonus platí na překážce, na kterou technika stačí. */
  techniques: ReadonlyMap<GameId, Technique>;
  slayerMasters: ReadonlyMap<GameId, SlayerMaster>;
  /** Rozptýlení v Thievingu. Platí ve své lokaci, jakmile jsou splněné požadavky. */
  distractions: Distraction[];
  /** Mastery guild podle skillu. */
  guilds: ReadonlyMap<GameId, Guild>;
  combat: CombatRules;
  /** Bonusy k jednomu zvířeti podle levelu v jeho deníku. */
  journalBonuses: { level: number; modifiers: Modifier[] }[];
  farming: FarmingRules;
  ranching: RanchingRules;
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
  /** Kolik zdraví vyléčí jeden kus. Null u předmětu, který není jídlo. */
  healing: number | null;
  /** Past do Huntingu. */
  trap: TrapInfo | null;
}

export interface TrapInfo {
  type: GameId;
  bonuses: Modifier[];
  /** Přičtou se za každý nezdar v jednom lovu. */
  failBonuses: Modifier[];
}

export interface EquipmentInfo {
  type: GameId;
  /** Další sloty, které předmět zabere. */
  occupiesSlots: GameId[];
  requirements: Requirement[];
  stats: Quantity[];
  ratings: DamageRatings;
  bonuses: Bonuses;
  weaponType: GameId | null;
  /** Druh poškození a živel zbraně. Bez zbraně null. */
  damageType: GameId | null;
  element: GameId | null;
  /** Zvláštní útoky, které předmět přidává. */
  attacks: AttackChance[];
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
  /** Kdy v boji ubude. Null, když to appka nepozná. */
  uses: FightUse[] | null;
}

/** Kdy v souboji ubude kus z opasku nebo cena modlitby. */
export interface FightUse {
  per: "ownAttack" | "enemyAttack" | "fight";
  chance: number;
}

/** Slot na modlitbu nebo do opasku. */
export interface AidSlot {
  id: GameId;
  type: GameId;
  requirements: Requirement[];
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
  | "astrology"
  | "hunting"
  | "farming"
  | "ranching";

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
  /** U pevného intervalu platí min = max. U Herblore jde o průměr na lahvičku. */
  intervalMs: { min: number; max: number };
  /** Fáze jednoho cyklu Herblore. Null u ostatních skillů. */
  brewing: BrewingPhases | null;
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
  /** Fáze lovu. Null mimo Hunting. */
  hunt: Hunt | null;
}

type Range = { min: number; max: number };

/** Hledání stop, stopování a past. Intervaly v ms. */
export interface Hunt {
  surveyMs: number;
  trackChance: number;
  steps: Range;
  trackMs: Range;
  trapMs: Range;
  trapChance: number;
  rareChance: number;
  tool: GameId | null;
  trapType: GameId;
  bait: { item: GameId; modifiers: Modifier[] } | null;
  /** Lov holýma rukama. Null, když u zvířete nejde. */
  trapless: { requirements: Requirement[]; modifiers: Modifier[] } | null;
  /** Bez deníku zůstává level deníku na 1. */
  hasJournal: boolean;
}

/** Plodiny a zvířata mají tvar receptu, ale v `recipes` nejsou, protože rostou na pozadí. */
export interface FarmingRules {
  categories: ReadonlyMap<GameId, { id: GameId; name: string; watering: Modifier[] }>;
  plots: ReadonlyMap<GameId, Place & { category: GameId }>;
  crops: ReadonlyMap<GameId, Crop>;
}

export interface Crop {
  recipe: Recipe;
  /** Kolikrát po první sklizni doroste znovu a za jak dlouho. */
  regrows: number;
  regrowMs: number;
  /** O kolik procent snižují úrodu choroby a škůdci bez ochrany. */
  disease: number;
  pests: number;
}

export interface RanchingRules {
  animals: ReadonlyMap<GameId, RanchAnimal>;
  /** Druhy zvířete, např. mládě. Bonusy platí jen pro zvíře samo. */
  variants: ReadonlyMap<GameId, { id: GameId; name: string; modifiers: Modifier[] }>;
  lands: ReadonlyMap<GameId, Place>;
  enclosures: Enclosure[];
}

/** Záhon nebo pozemek, který se kupuje. */
export interface Place {
  id: GameId;
  name: string;
  price: Quantity[];
  requirements: Requirement[];
}

export interface Enclosure extends Place {
  animals: GameId[];
  limit: number;
  /** Na co jde vylepšit. */
  next: GameId | null;
}

export interface RanchAnimal {
  /** Produkty a XP za jeden `intervalMs`, suroviny jsou krmení. */
  recipe: Recipe;
  child: GameId;
  matureMs: number;
  lifespanMs: number;
  price: Quantity[];
}

/** Příprava, zahřívání a míchání proběhnou jednou, plnění u každé lahvičky. V ms. */
export interface BrewingPhases {
  preparing: number;
  heating: number;
  stirring: number;
  bottling: number;
  /** Kolik lahviček dá jeden cyklus. */
  bottles: number;
}

export interface Obstacle {
  intervalMs: number;
  technique: GameId | null;
  difficulty: number;
  /** Past má pevnou šanci na úspěch. */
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
export type ProductGroup =
  | "main"
  | "random"
  | "special"
  | "junk"
  | "common"
  | "rare"
  /** Nález při hledání stop a kořist ze vzácného druhu zvířete. */
  | "survey"
  | "species";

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
  ratings: DamageRatings;
  damageType: GameId;
  element: GameId;
  /** Postoj se losuje podle váhy při každém souboji. */
  stances: { stance: GameId; weight: number }[];
  /** Zvláštní útoky. Zbytek do 100 % připadá na běžný útok. */
  attacks: AttackChance[];
  passives: GameId[];
  requirements: Requirement[];
  drops: Product[];
  currencyRewards: CurrencyReward[];
}

/** Síla a ochrana podle druhu poškození. Určují odolnost. */
export interface DamageRatings {
  power: Quantity[];
  protection: Quantity[];
}

export interface AttackChance {
  attack: GameId;
  chance: number;
}

/** Pravidla boje, která hra drží v datech. */
export interface CombatRules {
  /** Sloty, které hra v boji používá, a typ vybavení, který do nich patří. */
  slots: { id: GameId; type: GameId }[];
  prayerSlots: AidSlot[];
  beltSlots: AidSlot[];
  styles: ReadonlyMap<GameId, CombatStyleRules>;
  stances: ReadonlyMap<GameId, AttackStance>;
  /** Postoje podle typu zbraně, první je výchozí. */
  weaponStances: ReadonlyMap<GameId, GameId[]>;
  stats: ReadonlyMap<GameId, { isPercent: boolean; allowNegative: boolean }>;
  spells: ReadonlyMap<GameId, Spell>;
  attacks: ReadonlyMap<GameId, Attack>;
  /** Klíč je `EffectUse.effect`. */
  effects: ReadonlyMap<string, CombatEffect>;
  passives: ReadonlyMap<GameId, BonusSource>;
  areas: ReadonlyMap<GameId, CombatArea>;
  /** Trojúhelník stylů a výhody živlů. */
  matchups: Matchup[];
}

export interface CombatStyleRules {
  accuracyLevels: LevelRatio[];
  evasionLevels: LevelRatio[];
  /** `strength` je Melee a Ranged, `spell` je Magic. */
  maxHit:
    | { type: "strength"; stat: GameId; levels: LevelRatio[] }
    | { type: "spell"; stat: GameId; bonusStat: GameId; levels: LevelRatio[] };
  intervalStat: GameId;
  armourStat: GameId;
  wardStat: GameId;
  hitpointsLevel: GameId;
  usesSpells: boolean;
}

export interface LevelRatio {
  level: GameId;
  ratio: number;
}

export interface AttackStance {
  id: GameId;
  name: string;
  style: GameId;
  accuracyStat: GameId;
  evasionStat: GameId;
  experience: { skill: GameId; perDamage: number }[];
  bonuses: Bonuses;
}

export interface Spell {
  id: GameId;
  name: string;
  element: GameId;
  stats: Quantity[];
  ratings: DamageRatings;
  runes: Quantity[];
  /** Včetně požadavků celé knihy kouzel. */
  requirements: Requirement[];
  /** Útok, kterým kouzlo nahrazuje běžný. */
  attack: GameId | null;
}

export interface Attack {
  id: GameId;
  name: string;
  /** Zásah nejde uhnout. */
  unavoidable: boolean;
  /** Zásahy v pořadí. `delayMs` je prodleva před zásahem, první zásah ji nemá. */
  hits: { damage: AttackDamage[]; delayMs: number }[];
  /** Efekty před útokem. Přijdou, i když útok mine. */
  preHit: EffectUse[];
  /** Efekty každého zásahu, který neminul. */
  onHit: EffectUse[];
  /** Počet efektů, které appka neumí přečíst. */
  unsupportedEffects: number;
}

/**
 * `normal` losuje mezi min a max hitem, `maxHit` dá vždy max hit. `targetHitpoints` je podíl
 * zdraví, které soupeři zrovna zbývá.
 */
export interface AttackDamage {
  type: "normal" | "maxHit" | "targetHitpoints" | "unsupported";
  percent: number;
}

/** Dočasný bojový efekt, např. omráčení nebo otrava. Komu patří, tomu se tu říká nositel. */
export interface CombatEffect {
  id: GameId;
  name: string;
  /**
   * - `turns`: platí daný počet tahů
   * - `stun`: totéž a nositel zatím neútočí
   * - `overTime`: ubírá zdraví v pevných intervalech
   * - `stacking`: do konce souboje, sčítá se
   * - `endOfTurn`: do konce souboje, na konci každého tahu léčí nebo zraňuje
   */
  type: "turns" | "stun" | "overTime" | "stacking" | "endOfTurn" | "unsupported";
  /** Výchozí počet tahů, null u efektů bez tahů. */
  turns: number | null;
  /** Kolik stupňů přidá jedno použití. Rozsah se losuje. */
  stacks: { min: number; max: number };
  maxStacks: number;
  /** Bonusy nositele, násobí se počtem stupňů. `target` je vždy null. */
  modifiers: Modifier[];
  /** Jen u `overTime`. */
  ticks: { intervalMs: DurationMs; count: number } | null;
  /** Kolik zdraví ubere nebo vrátí jeden interval nebo konec tahu. */
  amount: EffectAmount | null;
  /** Zdraví přibývá, místo aby ubývalo. */
  heals: boolean;
  /** Efekt, který po vypršení nastoupí. */
  next: { effect: string; turns: number | null } | null;
}

export interface EffectAmount {
  /** Čí hodnota se bere: toho, kdo efekt způsobil, nebo nositele. */
  of: "source" | "bearer";
  type: "normal" | "maxHit" | "hitpoints" | "damageDealt" | "fixed";
  /** Podíl, u `fixed` přímo počet. */
  value: number;
}

export interface EffectUse {
  /** Klíč do `CombatRules.effects`. Samotné ID se mezi druhy efektů opakuje. */
  effect: string;
  to: "self" | "target";
  chance: number;
  /** Null znamená výchozí hodnotu efektu. */
  turns: number | null;
  stacks: { min: number; max: number } | null;
}

/** Efekt z vybavení, vlastnosti nepřítele nebo oblasti. */
export interface TriggeredEffect extends EffectUse {
  owner: "Player" | "Enemy";
  /**
   * `attack` je každý útok i mimo, `hit` jen zásah. U útoku z více zásahů bere `firstAttack` jen
   * první z nich, `firstAttackHit` také, pokud trefí, a `firstHit` první, který trefí.
   */
  trigger:
    | "start"
    | "attack"
    | "firstAttack"
    | "hit"
    | "firstHit"
    | "firstAttackHit"
    | "attackedHit"
    | "attackedFirstHit"
    | "attackedEvaded"
    | "death";
  /** Null u efektu, který platí vždycky. */
  condition: FightCondition | null;
}

/** Podmínka bonusu nebo efektu. Vyhodnocuje se znovu pro každý souboj. */
export type FightCondition =
  /** Nepřítel je úkol kteréhokoli Slayer mastera. Null `style` znamená jakýkoli styl. */
  | { type: "slayerTask"; style: GameId | null }
  | { type: "area"; area: GameId | null; category: GameId | null }
  /** Null znamená kteroukoli modlitbu. */
  | { type: "prayer"; prayer: GameId | null }
  | { type: "stance"; stance: GameId }
  | { type: "style"; style: GameId }
  | { type: "spell"; spell: GameId }
  | { type: "slotEquipped"; slot: GameId };

export interface CombatArea {
  id: GameId;
  name: string;
  /** Druh oblasti, např. Slayer Zones. Null, když ho data neuvádějí. */
  category: GameId | null;
  enemies: GameId[];
  darkness: number;
  passives: GameId[];
  /** Bonusy a efekty celé oblasti. Hráč je může vypnout nákupem v obchodě. */
  effect: Bonuses | null;
  requirements: Requirement[];
}

/** Zdroj předmětů, u kterého appka nezná čas. */
export interface ItemOrigin {
  type: "gather" | "chest";
  id: GameId;
  name: string;
  /** Null u truhly. */
  skill: GameId | null;
  /** Průměr na jedno provedení nebo otevření. */
  products: Quantity[];
  costs: Quantity[];
  requirements: Requirement[];
}

export interface Dungeon {
  id: GameId;
  name: string;
  darkness: number;
  requirements: Requirement[];
  /** Po sobě jdoucí skupiny. Z víc možných nepřátel se losuje podle váhy. */
  waves: { enemies: { enemy: GameId; weight: number }[]; count: number }[];
  /** Předměty, které dá jedno dokončení v průměru. */
  rewards: Quantity[];
}

export interface Quest {
  id: GameId;
  name: string;
  requirements: Requirement[];
  steps: { id: string; tasks: QuestTask[] }[];
}

/** Úkoly v kroku jdou po sobě. Úkol je hotový po splnění cílů a odevzdání věcí. */
export interface QuestTask {
  id: string;
  goals: QuestGoal[];
  conditions: Requirement[];
  costs: Quantity[];
}

export type QuestGoal = { id: string; count: number } & (
  | { type: "item"; skill: GameId; item: GameId }
  | { type: "kill"; enemy: GameId; style: GameId | null }
  /** `perOutput`: počítají se vyrobené kusy, ne dokončení. */
  | { type: "recipe"; skill: GameId; recipe: GameId; perOutput: boolean }
  | { type: "dungeon"; dungeon: GameId }
  /** Činnost bez modelu, např. sázení nebo lov. */
  | { type: "other"; skill: GameId; object: GameId | null }
);

/** Nákup v obchodě nebo upgrade předmětu. */
export interface ItemOffer {
  id: GameId;
  type: "shop" | "upgrade";
  items: Quantity[];
  /** Předměty i měny za jeden nákup. */
  costs: Quantity[];
  requirements: Requirement[];
}

export interface Matchup extends BonusSource {
  dimension: "style" | "element";
  player: GameId;
  enemy: GameId;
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

export interface Prayer extends BonusSource {
  /** Druh slotu, do kterého patří. */
  type: GameId;
  requirements: Requirement[];
  /** Co stojí každé spotřebování. */
  cost: Quantity | null;
  /** Null, když appka nepozná, kdy se platí. */
  uses: FightUse[] | null;
}

export interface AstrologyNode extends BonusSource {
  /** Podmínky k odemčení, např. level skillu, ke kterému uzel patří. */
  requirements: Requirement[];
}

export interface Constellation {
  id: GameId;
  name: string;
  /** Kolik poznatků je potřeba na první, druhý a další malý uzel. */
  unlockKnowledge: number[];
  minorNodes: GameId[];
}

export interface Technique extends BonusSource {
  requirements: Requirement[];
  levelCap: number;
}

export interface SlayerMaster {
  id: GameId;
  name: string;
  requirements: Requirement[];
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
  /** Null u úkolů s počítadlem a jednorázových, jejichž splnění uvádí save. */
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
  | { type: "techniqueLevel"; technique: GameId; level: number }
  /** Aspoň `count` technik na daném levelu. */
  | { type: "techniqueCount"; count: number; level: number }
  /** Aspoň `count` zvířat s daným levelem v deníku Huntingu. */
  | { type: "journalCount"; count: number; level: number }
  | { type: "unsupported"; sourceType: string };

export type Requirement =
  | { type: "level"; skill: GameId; level: number }
  | { type: "shopPurchase"; purchase: GameId; amount: number }
  | { type: "masteryGuildRank"; skill: GameId; rank: GameId }
  | { type: "toolEquipped"; skill: GameId; item: GameId }
  | StatisticCondition
  | { type: "questComplete"; quest: GameId }
  /** Platí, jen když quest zrovna čeká na tenhle krok, případně na jeho úkol. */
  | { type: "questStepActive"; quest: GameId; step: number; task: number | null }
  | { type: "techniqueLevel"; technique: GameId; level: number }
  | { type: "itemEquipped"; item: GameId }
  /** Stačí splnit jednu z možností. */
  | { type: "anyOf"; options: Requirement[] }
  /** Typ, který appka zatím neumí. Vyhodnotí se jako `unknown`. */
  | { type: "unsupported"; sourceType: string };

export interface Bonuses {
  modifiers: Modifier[];
  effects: TriggeredEffect[];
  /** Počet bojových efektů, které appka neumí přečíst. */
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
  /** Podmínka, kterou appka umí vyhodnotit v souboji. */
  condition: FightCondition | null;
  /** True, pokud má podmínku nebo škálování, které appka neumí. */
  unsupportedCondition: boolean;
}

export type GameDataResult = { ok: true; data: GameData } | { ok: false; error: GameDataError };

export interface GameDataError {
  code: "NOT_FOUND" | "ACCESS_DENIED" | "UNSUPPORTED_PACKAGE" | "INVALID_DATA";
  message: string;
}
