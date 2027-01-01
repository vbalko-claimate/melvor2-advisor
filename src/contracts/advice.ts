import type { Confidence, DurationMs, GameId, IsoDateTime, Quantity } from "./common.js";
import type { GameData, Requirement } from "./game-data.js";
import type {
  Correction,
  EquippedItem,
  GameState,
  SlayerTask,
  ToolbeltSlot,
} from "./game-state.js";

export type RequirementStatus = "met" | "unmet" | "unknown";

export interface RequirementResult {
  requirement: Requirement;
  status: RequirementStatus;
}

/** Rozpis jednoho čísla (UC-06). */
export interface Explanation {
  formulaId: string;
  confidence: Confidence;
  base: number;
  applied: { source: string; stat: string; value: number }[];
  notApplied: { source: string; reason: string }[];
  result: number;
}

export type SkillMetric = "xpPerHour" | "gpPerHour";

export interface ActionAdvice {
  skill: GameId;
  recipe: GameId;
  name: string;
  /** Průměrný čas a XP jednoho dokončení, např. pokáceného stromu nebo pokusu o uvaření. */
  msPerCompletion: DurationMs;
  xpPerCompletion: number;
  /** Šance, že dokončení něco dá. Pod 1 jen u Cookingu a Thievingu. */
  successChance: number;
  availability: RequirementStatus;
  requirements: RequirementResult[];
  xpPerHour: Explanation;
  /** Null, pokud akce nic prodejného neprodukuje. */
  gpPerHour: Explanation | null;
  /** Nástroj, který akce vyžaduje a spotřebovává. Taková akce nejde dělat nepřetržitě. */
  consumedTool: GameId | null;
  /** Akce se nejspíš často nepovede a skutečná rychlost může být mnohem nižší. */
  risky: boolean;
  /** Null u akcí bez surovin. */
  supplies: Supplies | null;
  /** Oprava XP naučená z měření. `computed` je XP za hodinu před ní. */
  correction: (Omit<Correction, "skill"> & { computed: number }) | null;
}

export interface Supplies {
  /** Co chybí k jednomu dokončení. */
  missing: Quantity[];
  /** Na jak dlouho vystačí zásoby v bance. */
  lastsForMs: DurationMs;
}

export interface SkillAdvice {
  skill: GameId;
  metric: SkillMetric;
  /** Hlavní rada: nejlepší akce, která jde jistě dělat delší dobu. */
  recommended: GameId | null;
  /** Akce s `availability` `met` nebo `unknown`, seřazené sestupně podle metriky. */
  actions: ActionAdvice[];
  /** Akce s `availability` `unmet`, od nejbližšího odemknutí. */
  upcoming: ActionAdvice[];
  /** Názvy akcí, které appka spočítat neumí. */
  withoutModel: string[];
  /** Vlivy, které appka nepočítá, takže ve výpočtu můžou chybět. */
  unreadSources: string[];
}

/** Skilly, které appka umí porovnat, a důvody u ostatních. */
export interface SkillCoverage {
  supported: GameId[];
  /** Rostou na pozadí, takže mají vlastní přehled místo srovnání akcí. */
  passive: GameId[];
  /** `byFighting` mají skilly, které v návrzích zastupuje souboj. */
  unsupported: { skill: GameId; reason: string; byFighting: boolean }[];
}

/** Přehled Farmingu nebo Ranchingu. */
export interface PassiveAdvice {
  skill: GameId;
  /** Jak často hráč sklízí. Null znamená hned, jak něco dozraje. */
  visitMs: DurationMs | null;
  running: PassivePlace[];
  /** Kolik XP za hodinu dává to, co právě běží. */
  runningXpPerHour: number;
  groups: { id: GameId; name: string; slots: number; options: PassiveOption[] }[];
  unreadSources: string[];
}

export interface PassivePlace {
  /** Záhon nebo druh zvířete. */
  id: GameId;
  name: string;
  /** Co na záhonu je. U zvířat null. */
  content: string | null;
  status: "empty" | "growing" | "ready" | "child" | "adult";
  count: number;
  readyAt: IsoDateTime | null;
}

/** Jedna plodina na jednom záhonu nebo jedno zvíře. */
export interface PassiveOption {
  id: GameId;
  name: string;
  availability: RequirementStatus;
  requirements: RequirementResult[];
  /** Jak dlouho roste, u zvířete do dospělosti. */
  growMs: DurationMs;
  /** Jen u zvířat. */
  lifespanMs: DurationMs | null;
  /** Kolik zvířat se vejde do největší ohrady, kterou jde postavit. Jen u zvířat. */
  capacity: number | null;
  xpPerHour: Explanation;
  gpPerHour: Explanation | null;
  /** Za jednu sklizeň, u zvířete za hodinu. */
  products: Quantity[];
  /** Osivo na jednu sklizeň, u zvířete krmení na hodinu. */
  costs: Quantity[];
  /** Kupní cena zvířete. */
  price: Quantity[];
}

/** Level nebo předmět, na kterém stojí něco jinde. */
export interface Gap {
  need:
    | { type: "level"; skill: GameId; level: number }
    | {
        type: "item";
        item: GameId;
        quantity: number;
        /** Čím ho jde teď získat. */
        source: { skill: GameId; recipe: GameId };
        estimatedMs: DurationMs;
      };
  /** Kde to chybí a co to přinese. */
  reasonText: string;
  /** Jak moc to pomůže, 0–1. */
  strength: number;
}

interface NextStepBase {
  /** `gap`: chybí to jinde, viz `Gap`. */
  reason: "goal" | "gap" | "slayerTask" | "unlock" | "supplies" | "lagging";
  reasonText: string;
  /** Čas do `targetLevel`, do posledního zabití, nebo do spotřebování zásob. */
  estimatedMs: DurationMs;
  /** Null, pokud suroviny dojdou dřív, než by hráč dosáhl dalšího levelu, nebo o level nejde. */
  targetLevel: number | null;
  /** Skóre 0–1 podle design plánu. */
  score: number;
}

export interface SkillStep extends NextStepBase {
  kind: "skill";
  action: ActionAdvice;
  /** Kolik čeho je potřeba, když jde o předmět do plánu nebo o předmět, který chybí jinde. */
  targetItem: Quantity | null;
}

export interface FightStep extends NextStepBase {
  kind: "fight";
  option: FightOption;
  /** Skill, kterého se týká `targetLevel`. */
  targetSkill: GameId | null;
  /** Kolik zabití zbývá do konce úkolu nebo kroku plánu. Null, když o ně nejde. */
  targetKills: number | null;
}

/** Jeden návrh, co dělat teď. */
export type NextStep = SkillStep | FightStep;

export interface NextAdvice {
  /** Nejvýše tři, od nejdůležitějšího. Souboj je mezi nimi nejvýš jeden. */
  steps: NextStep[];
  /** Jestli návrhy počítají i se souboji. `none`: žádný teď nejde vést bez dozoru. */
  fights: "included" | "none" | "skipped";
  /** Co všechno někde chybí, od nejdůležitějšího. */
  gaps: Gap[];
  /** Co jde udělat hned. */
  chores: Chore[];
}

/** Drobnost, která nepřeruší běžící akci. */
export interface Chore {
  /** `plot` je nákup záhonu nebo pozemku, `pen` stavba ohrady. */
  kind: "astrology" | "harvest" | "sow" | "plot" | "pen" | "animal";
  skill: GameId;
  text: string;
  /** Které uzly, co zasít nebo kolik to stojí. */
  detail: string;
  /** Jde to udělat hned. Na ostatní ještě chybí peníze, materiál, level nebo sklizeň. */
  isReady: boolean;
  /** Kolik XP za hodinu přibude. Null, když o XP nejde. */
  xpPerHour: number | null;
}

interface UnattendedBase {
  /** Proč zrovna tohle. Null, když rozhodl jen postup. */
  reasonText: string | null;
  /** Na jak dlouho vystačí zásoby. Null, když nic nespotřebovává. */
  lastsForMs: DurationMs | null;
  /** Kolik přibude za celou dobu, nebo než dojdou zásoby. Od největšího postupu. */
  progress: { skill: GameId; experience: number; fromLevel: number; toLevel: number }[];
  score: number;
}

/** Co nechat běžet bez zásahu hráče. */
export type UnattendedOption = UnattendedBase &
  ({ kind: "skill"; action: ActionAdvice } | { kind: "fight"; option: FightOption; kills: number });

export interface UnattendedAdvice {
  durationMs: DurationMs;
  /** Vydrží celou dobu, od nejlepšího. Z každého skillu jedna akce a k tomu jeden souboj. */
  options: UnattendedOption[];
  /** Zásoby dojdou dřív. Jen když ze skillu nic nevydrží, nebo by tohle i tak přineslo víc. */
  tooShort: UnattendedOption[];
  /** Skilly, které bez dozoru doporučit nejde. */
  unsuitable: { skill: GameId; reason: string }[];
  fights: NextAdvice["fights"];
  gaps: Gap[];
  chores: Chore[];
}

/** Souboj vhodný bez dozoru i se sestavou. */
/** Všechno, s čím výpočet souboje počítal. Prohlížeč to porovnává se současným stavem. */
export interface FightLoadout {
  style: GameId;
  equipment: EquippedItem[];
  stance: {
    id: GameId;
    /** Jak se jmenuje ve hře. */
    name: string;
    /** Postoj se ve hře volí pro každý druh zbraně zvlášť. */
    weaponType: GameId | null;
    /** Platí, dokud hráč pro ten druh zbraně žádný nezvolí. */
    preset: GameId | null;
  };
  spell: GameId | null;
  prayers: GameId[];
  toolbelt: ToolbeltSlot[];
  /** Na jak dlouho vystačí body modliteb a věci v opasku. Null, když nic neubývá. */
  aidsLastMs: DurationMs | null;
  /** Null, když jídlo není potřeba nebo žádné není. */
  food: GameId | null;
}

export interface FightOption {
  enemy: GameId;
  name: string;
  area: string | null;
  gear: GearAdvice;
  /** Viz `IdleCheck`. */
  food: IdleCheck["food"];
  wornFood: IdleCheck["food"];
  /** Bez jídla ho postava přežít nemusí, takže se musí hlídat, aby nedošlo. */
  needsFood: boolean;
  /** Na jak dlouho vystačí modlitby a opasek, když na nich stojí bezpečí. Jinak null. */
  aidsLastMs: DurationMs | null;
  /** Postoj, jak se jmenuje ve hře, a jestli je k té zbrani zvolený. */
  stance: { name: string; isChosen: boolean };
  /** Co musí hráč udělat, než souboj začne, např. převléknout se. Prázdné, když nic. */
  setup: string[];
  loadout: FightLoadout;
}

/** Skilly a nepřátelé, které teď potřebuje cíl. */
export interface WantedFights {
  /** Nepřátelé, se kterými se trénovat nemá. */
  avoid?: GameId[];
  skills: GameId[];
  /** Styl je vyplněný, když ho krok vyžaduje. */
  enemies: { enemy: GameId; style: GameId | null }[];
}

/** Jak dopadla akce, která běžela dlouho bez přerušení. */
export interface RunCheck {
  /** Skill nebo boj. */
  entity: GameId;
  recipe: GameId | null;
  name: string;
  from: IsoDateTime;
  to: IsoDateTime;
  /** Zatím neskončila. */
  isOpen: boolean;
  ranMs: DurationMs;
  /** Jak dlouho se po ní nic nedělo. */
  idleMs: DurationMs;
  expectedLastsForMs: DurationMs | null;
  /** `expected` je odhad za dobu, po kterou akce opravdu běžela. Null bez odhadu. */
  progress: { skill: GameId; experience: number; expected: number | null }[];
  /** (skutečnost − odhad) ÷ odhad za všechny skilly. Null bez odhadu. */
  deviation: number | null;
  verdict: "expected" | "slower" | "faster" | "stopped" | "unknown";
  verdictText: string;
}

/** Něco, kvůli čemu by se měl hráč vrátit ke hře. */
export interface RunAlert {
  /** `stopped`: nic neběží. `ending`: brzy dojdou zásoby. */
  kind: "stopped" | "ending";
  /** Null, když appka neviděla, co běželo předtím. */
  name: string | null;
  /** Odkdy se nic neděje, nebo kdy končící akce začala. Odliší jednotlivá upozornění. */
  since: IsoDateTime;
  /** Na jak dlouho ještě vystačí zásoby. Jen u `ending`. */
  remainingMs: DurationMs | null;
}

export interface Measurement {
  skill: GameId;
  recipe: GameId;
  from: IsoDateTime;
  to: IsoDateTime;
  samples: number;
  xpPerHour: number;
  /** Kolik času ve hře měření pokrývá. */
  durationMs: DurationMs;
  /** (naměřeno − spočteno) ÷ spočteno. Null bez výpočtu. */
  deviation: number | null;
}

/** Hodnoty jednoho bojovníka proti konkrétnímu soupeři, stejné jako na bojové obrazovce hry. */
export interface FighterStats {
  style: GameId;
  stance: GameId;
  element: GameId | null;
  maxHitpoints: number;
  attackIntervalMs: DurationMs;
  accuracy: number;
  /** Obrana proti stylu a postoji soupeře. */
  evasion: number;
  /** Šance zasáhnout soupeře běžným útokem. */
  hitChance: number;
  /** Rozsah běžného útoku před odolností soupeře. */
  minHit: number;
  maxHit: number;
  /** Max hit po odolnosti soupeře. */
  maxHitDealt: number;
  /** Podíl poškození, který bojovník neutrpí. */
  resistance: number;
  criticalChance: number;
  armour: number;
  ward: number;
}

/** Odhad opakovaných soubojů s jedním nepřítelem. */
export interface FightEstimate {
  enemy: GameId;
  /** Null u nepřátel mimo běžné oblasti, např. v dungeonech. */
  area: GameId | null;
  spell: GameId | null;
  /** Modlitby a bojový opasek, se kterými odhad počítal. */
  prayers: GameId[];
  toolbelt: ToolbeltSlot[];
  player: FighterStats;
  opponent: FighterStats;
  /** False, pokud nepřítele nejde zranit nebo je souboj neúměrně dlouhý. Časy pak neplatí. */
  winnable: boolean;
  /** Průměrná doba souboje bez prodlevy před dalším nepřítelem. */
  killTimeMs: DurationMs;
  spawnMs: DurationMs;
  killsPerHour: number;
  experiencePerHour: { skill: GameId; value: number }[];
  /** Průměr na jeden souboj a na hodinu i s prodlevami, bez zdraví vráceného efekty a vysáváním. */
  damageTakenPerKill: number;
  damageTakenPerHour: number;
  /** Nejvyšší možné poškození jedním zásahem včetně zvláštních útoků. */
  hardestHitTaken: number;
  /** Šance vyhrát jeden souboj s plným zdravím a bez jídla. */
  survivalChance: number;
  /** Nepřítel nebo oblast má efekty, které výpočet neumí. Přežití pak může být nižší. */
  enemyEffects: boolean;
  confidence: Confidence;
  applied: Explanation["applied"];
  notApplied: Explanation["notApplied"];
}

/** `unknown`: souboj vypadá bezpečně, ale nepřítel má efekty, které výpočet neumí. */
export type FightSafety = "safe" | "unsafe" | "unknown";

/** Nejlepší vlastněná sestava pro jeden styl boje. */
export interface GearAdvice {
  style: GameId;
  equipment: EquippedItem[];
  /** Změny proti současnému vybavení. Null znamená prázdný slot. */
  changes: { slot: GameId; from: GameId | null; to: GameId | null }[];
  /** Postoj a kouzlo jsou součástí odhadu. */
  fight: FightEstimate;
  safety: FightSafety;
  /** Střelivo nebo runa, která dojde první. Null, pokud styl nic nespotřebovává. */
  supplies: { item: GameId; lastsForMs: DurationMs } | null;
  /** False, pokud výpočet kvůli množství kombinací některé vynechal. */
  exhaustive: boolean;
}

/** Porovnání stylů proti jednomu nepříteli (UC-07). */
export interface GearReport {
  enemy: GameId;
  /** Od nejlepšího. První místo má sestava, která přežije a zabíjí nejrychleji. */
  styles: GearAdvice[];
  /** Styly, pro které hráč nemá použitelnou sestavu. */
  unavailable: { style: GameId; reason: string }[];
  /** Souboj v současném vybavení. Null, pokud ho nejde spočítat. */
  current: { fight: FightEstimate; safety: FightSafety } | null;
}

/** Jak dlouho jde s jednou sestavou bojovat bez dozoru. */
export interface IdleCheck {
  style: GameId;
  loadout: FightLoadout;
  /** Jídlo z banky, které vystačí nejdéle. Null, když žádné není nebo není potřeba. */
  food: { item: GameId; perHour: number; lastsForMs: DurationMs } | null;
  /** Jídlo nasazené do boje. Jen to postava jí sama. Null, když žádné není nebo není potřeba. */
  wornFood: IdleCheck["food"];
  /** Viz `FightOption.aidsLastMs`. */
  aidsLastMs: DurationMs | null;
  /** Proč se nehodí k hraní bez dozoru. Prázdné, když se hodí. */
  risks: string[];
}

/** Porovnání stylů doplněné o hraní bez dozoru. */
export interface GearCheck extends GearReport {
  /** Ve stejném pořadí jako `styles`. */
  idle: IdleCheck[];
  /** Nejlepší styl, který se hodí k hraní bez dozoru. Null, když žádný takový není. */
  recommended: GameId | null;
  /** Proč se k nepříteli teď nejde dostat. Null, když to jde. */
  locked: string | null;
}

/** Odkud se dá předmět získat. */
export interface ItemSource {
  type: "craft" | "shop" | "upgrade" | "drop";
  /** Recept, nákup, upgrade nebo nepřítel. */
  id: GameId;
  /** Skill receptu. U `drop` se skillem jde o náhodnou kořist, např. z krádeže. */
  skill: GameId | null;
}

export interface UpgradeAdvice {
  item: GameId;
  /** Kolik kusů odhad počítá, u střeliva celou zásobu. */
  quantity: number;
  /** Typ vybavení, podle kterého se pozná slot. */
  type: GameId;
  source: ItemSource;
  /** Co chybí k poslednímu kroku. */
  missing: Quantity[];
  /** Null, když se čas nedá odhadnout. */
  estimatedMs: DurationMs | null;
  /** O kolik víc zabití za hodinu, 0.1 znamená o 10 % víc. */
  gain: number;
  /** O kolik stoupne šance na přežití. */
  survivalGain: number;
  /** Nejlepší souboj s novým kusem. */
  style: GameId;
  safety: FightSafety;
}

/** Co si pořídit proti jednomu nepříteli (UC-08). */
export interface UpgradeReport {
  enemy: GameId;
  /** Od největšího přínosu na čas. Bez odhadu času až na konci. */
  upgrades: UpgradeAdvice[];
  /** Pomohly by, ale appka neví, jak je teď získat. */
  unreachable: { item: GameId; gain: number; survivalGain: number }[];
}

export type EnemyGoal =
  { type: "xp" } | { type: "gp" } | { type: "slayerTask" } | { type: "drop"; item: GameId };

export interface EnemyAdvice {
  enemy: GameId;
  gear: GearAdvice;
  /** XP, GP, zabití z úkolu nebo kusy předmětu za hodinu. */
  valuePerHour: number;
  /** Průměrný čas do dropu nebo do konce úkolu. Null u XP a GP. */
  estimatedMs: DurationMs | null;
  /** Jen u cíle `slayerTask`. */
  task: SlayerTask | null;
  /** Viz `IdleCheck`. */
  food: IdleCheck["food"];
  risks: IdleCheck["risks"];
}

/** S kým bojovat kvůli zvolenému cíli (UC-09). */
export interface EnemyReport {
  goal: EnemyGoal;
  /** Vhodní i k hraní bez dozoru, od nejlepšího. */
  recommended: EnemyAdvice[];
  /** Porazit je jde, ale ne bez dozoru. */
  risky: EnemyAdvice[];
  unavailable: { enemy: GameId; reason: string }[];
}

/** Činnost, kterou jde v plánu vypnout. ID má tvar „druh ID“, u receptu „recipe skill recept“. */
export interface Activity {
  id: string;
  name: string;
}

/** Věci, které si hráč nechá připravit před zvoleným krokem. */
export interface ExtraStep {
  /** ID kroku. Když v plánu chybí, příprava se udělá před cílem. */
  before: string;
  item: GameId;
  /** Kolik jich hráč chtěl mít v bance. */
  quantity: number;
  /** Hotovo je, až postava za celou hru získá tolik kusů. */
  until: number;
}

/** Jak si hráč plán upravil. */
export interface PlanChoices {
  avoid?: Activity[];
  prepare?: ExtraStep[];
}

export type Goal = GoalTarget & PlanChoices;

export type GoalTarget =
  | { type: "level"; skill: GameId; level: number }
  | { type: "item"; item: GameId; quantity: number }
  | { type: "dungeon"; dungeon: GameId }
  | { type: "quest"; quest: GameId }
  /** Porazit nepřítele aspoň jednou, i když na něj hráč teď nemá. */
  | { type: "enemy"; enemy: GameId }
  /** Dodělat slayer úkol na tohohle nepřítele. Kolik jich zbývá, je ve stavu hry. */
  | { type: "slayerTask"; enemy: GameId }
  /** Moct dělat akci, i když je teď zamčená. */
  | { type: "action"; skill: GameId; recipe: GameId };

export type GoalPlan =
  | {
      status: "planned";
      goal: Goal;
      /** Každý krok závisí jen na krocích před sebou. */
      steps: GoalStep[];
      /** Součet známých časů nehotových kroků. */
      estimatedMs: DurationMs;
      /** Kolik nehotových kroků čas nemá. */
      unknownSteps: number;
      /** Kroky splněné od prvního otevření plánu, od nejnovějšího. Doplní je až server. */
      past?: DoneStep[];
    }
  | { status: "impossible"; goal: Goal; reason: string };

/** Krok, který hráč splnil. V dalším plánu už být nemusí, třeba když se suroviny spotřebovaly. */
export interface DoneStep {
  id: string;
  description: string;
  doneAt: IsoDateTime;
}

export interface GoalStep {
  id: string;
  /** ID kroků, které musí být hotové dřív. */
  dependsOn: string[];
  description: string;
  /** Jak na to nebo na co si dát pozor. */
  note: string | null;
  /** Null, když se čas nedá odhadnout. */
  estimatedMs: DurationMs | null;
  done: boolean;
  /** Zbývá a nic dalšího na něj nečeká dřív, jde tedy začít hned. */
  ready: boolean;
  /** Vyplněné u kroků, které zvyšují level skillu. */
  training: GoalTraining | null;
  /** Vyplněné u soubojů s jedním nepřítelem, i když na něj hráč ještě nemá. */
  fight: GoalFight | null;
  /** Vyplněné u předmětů, které dává jedna činnost ve skillu. */
  making: GoalMaking | null;
  /** Null u kroků, které jsou buď hotové, nebo ne. */
  measure: StepMeasure | null;
  /** Co se v kroku dělá a jde nahradit něčím jiným. */
  activities: Activity[];
  /** Bezpečný souboj, který krok na řadě splní. Null, když žádný takový není. */
  combat: Pick<FightOption, "name" | "setup" | "needsFood"> | null;
  /** Celá výbava na souboj. Null u kroků bez boje a tam, kde sestavu appka nezná. */
  loadout: FightLoadout | null;
}

/** Číslo ve hře, podle kterého se pozná, jak je krok daleko. */
export type StepSource =
  | { type: "item"; item: GameId }
  | { type: "experience"; skill: GameId }
  | { type: "slayerTask"; enemy: GameId }
  | { type: "statistic"; statistic: GameId; object: GameId | null }
  | { type: "questGoal"; quest: GameId; step: number; task: number; goal: string };

export interface StepMeasure {
  source: StepSource;
  /** Kde krok začínal při sestavení plánu. Platí k tomu `estimatedMs`. */
  value: number;
  target: number;
}

export interface GoalMaking {
  skill: GameId;
  recipe: GameId;
  /** Název činnosti ve hře. */
  name: string;
  item: GameId;
  /** Kolik kusů ještě chybí. Popis kroku uvádí celkový počet. */
  quantity: number;
}

export interface GoalFight {
  enemy: GameId;
  /** Null, když je styl jedno. */
  style: GameId | null;
  /** U náhodné kořisti průměr. */
  kills: number;
}

export interface GoalTraining {
  skill: GameId;
  level: number;
}

export interface NextStepOptions {
  excludedSkills: readonly GameId[];
  /** Plán zvoleného cíle. Zvýhodní skilly, které jde kvůli němu trénovat hned. */
  goalPlan?: GoalPlan | null;
  /** Souboje, ze kterých jde vybírat. Bez nich se navrhují jen skilly. */
  fights?: readonly FightOption[];
  /** Co jinde chybí. Zvýhodní skilly a akce, které to doplní. */
  gaps?: readonly Gap[];
}

export interface UnattendedOptions extends NextStepOptions {
  durationMs: DurationMs;
}

/** Čisté funkce: stejné vstupy dají vždy stejný výsledek. */
export interface AdviceEngine {
  /** Null u skillu bez modelu. */
  skillAdvice(
    state: GameState,
    data: GameData,
    skill: GameId,
    metric: SkillMetric,
  ): SkillAdvice | null;
  /** Vrací nejvýše tři návrhy. */
  nextSteps(state: GameState, data: GameData, options: NextStepOptions): NextStep[];
  unattended(
    state: GameState,
    data: GameData,
    options: UnattendedOptions,
  ): Omit<UnattendedAdvice, "fights" | "gaps" | "chores">;
  findChores(
    state: GameState,
    data: GameData,
    options: { excludedSkills: readonly GameId[]; now: number },
  ): Chore[];
  findGaps(state: GameState, data: GameData, excludedSkills: readonly GameId[]): Gap[];
  bestGear(state: GameState, data: GameData, enemy: GameId): GearReport | null;
  upgrades(state: GameState, data: GameData, enemy: GameId): UpgradeReport | null;
  enemies(state: GameState, data: GameData, goal: EnemyGoal): EnemyReport;
  planGoal(state: GameState, data: GameData, goal: Goal): GoalPlan;
}
