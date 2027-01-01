import type {
  EnemyAdvice,
  EnemyGoal,
  EnemyReport,
  FightLoadout,
  GearAdvice,
  GearCheck,
  GearReport,
} from "../contracts/advice.js";
import type { GameId, Quantity } from "../contracts/common.js";
import type { Enemy, GameData } from "../contracts/game-data.js";
import type { EquippedItem, GameState, SlayerTask } from "../contracts/game-state.js";
import { type Aids, aidStock, aidsLast, aidsOf, isSameAids, lastingOnly } from "./aids.js";
import { type BonusPool, collectOtherBonuses, collectOutfitBonuses } from "./bonuses.js";
import { estimateFight, findArea } from "./fight.js";
import { COMBAT, CombatBonuses, matchFighters, situationOf } from "./fighters.js";
import { safetyOf, usesPerKill } from "./gear.js";
import { isRecalled, recallGear, rememberGear } from "./gear-memo.js";
import { inOutfit, loadoutFor, weaponType } from "./loadout.js";
import { checkRequirements, combineStatuses } from "./requirements.js";

const HOUR = 3_600_000;
const GOLD = "MelvorBase:GoldPieces" as GameId;
/** Pod touhle částí zdraví postava sama jí. Vyšší práh z obchodu je rezerva navíc. */
export const AUTO_EAT_THRESHOLD = 0.25;
/** Rezerva na jed a krvácení mezi zásahem a jídlem. */
export const HIT_RESERVE = 1.15;
/** Kratší hraní bez dozoru za radu nestojí. */
export const MIN_IDLE_MS = HOUR;
/** Na ověření, jestli to jde i v něčem jiném, stačí tolik co rychlému hledání. */
const AID_FIGHTS = 1000;

/** Kvůli menšímu zrychlení nemá cenu se převlékat. */
const WORTH_CHANGING = 0.03;

/** Kvůli pár nepřátelům se pomocníci nevyplatí. */
const CREW_FROM = 12;

/** Prozkoumá víc nepřátel najednou. Koho ve výsledku není, toho si průzkum spočítá sám. */
export type Crew = (
  state: GameState,
  data: GameData,
  enemies: readonly GameId[],
) => ReadonlyMap<GameId, GearReport | null>;

/** Pamatuje si nejlepší rychlou sestavu na nepřítele, ať se nepočítá vícekrát. */
export class Scout {
  readonly #state: GameState;
  readonly #data: GameData;
  readonly #other: BonusPool;
  readonly #known = new Map<GameId, GearAdvice[]>();

  readonly #crew: Crew | null;

  constructor(state: GameState, data: GameData, crew: Crew | null = null) {
    this.#state = state;
    this.#data = data;
    this.#crew = crew;
    this.#other = collectOtherBonuses(state, data, COMBAT);
  }

  gear(enemy: GameId): GearAdvice | null {
    return this.styles(enemy)[0] ?? null;
  }

  /** Nejlepší sestava pro každý použitelný styl, od nejlepší. */
  styles(enemy: GameId): GearAdvice[] {
    let styles = this.#known.get(enemy);
    if (!styles) {
      styles = this.report(enemy)?.styles ?? [];
      this.#known.set(enemy, styles);
    }
    return styles;
  }

  /** Celá výbava i s jídlem, které by postava měla mít nasazené. */
  loadout(gear: GearAdvice): FightLoadout {
    const [best, worn] = [this.food(gear), this.wornFood(gear)];
    const food = (worn?.lastsForMs ?? 0) >= MIN_IDLE_MS ? worn : (best ?? worn);
    return loadoutFor(gear, food?.item ?? null, this.#state, this.#data);
  }

  report(enemy: GameId): GearReport | null {
    return recallGear(this.#state, this.#data, enemy, this.#options);
  }

  /** Připraví sestavy na víc nepřátel najednou. Bez pomocníků se počítají, až když je někdo chce. */
  survey(enemies: readonly Enemy[]): void {
    if (!this.#crew) return;
    const missing = enemies.flatMap(({ id }) =>
      this.#known.has(id) || isRecalled(this.#state, this.#data, id, this.#options) ? [] : id,
    );
    if (missing.length < CREW_FROM) return;
    for (const [id, report] of this.#crew(this.#state, this.#data, missing)) {
      rememberGear(this.#state, this.#data, id, this.#options, report);
    }
  }

  get #options() {
    return { effort: "quick", other: this.#other, tolerance: WORTH_CHANGING } as const;
  }

  /** Sestavy na souboj v daném postoji: stejná, pokud ho její zbraň umí, a nejlepší pro něj. */
  inStance(gear: GearAdvice, stance: GameId): GearAdvice[] {
    if (gear.fight.player.stance === stance) return [gear];
    const type = weaponType(gear.equipment, this.#data);
    const isAble = type && this.#data.combat.weaponStances.get(type)?.includes(stance);
    const same = isAble ? this.#estimate(gear, stance) : null;
    return [same, this.posed(gear.fight.enemy, stance)].filter((entry) => entry !== null);
  }

  /** Nejlepší sestava na nepřítele v daném postoji. Null, když ho žádná vlastní zbraň neumí. */
  posed(enemy: GameId, stance: GameId): GearAdvice | null {
    const options = { ...this.#options, stance };
    return recallGear(this.#state, this.#data, enemy, options)?.styles[0] ?? null;
  }

  /** Průzkum, jako by hráč měl v bance i tyhle kusy. */
  owning(items: readonly GameId[]): Scout {
    const added = items.map((id) => ({ id, quantity: 1, tab: 0 }));
    return new Scout({ ...this.#state, bank: [...this.#state.bank, ...added] }, this.#data);
  }

  /** Stejný souboj v jiném vybavení. */
  wearing(gear: GearAdvice, equipment: EquippedItem[]): GearAdvice | null {
    return this.#estimate({ ...gear, equipment });
  }

  /** Stejná sestava s tím, co má hráč v modlitbách a opasku teď. Null, když je to totéž. */
  asPraying(gear: GearAdvice): GearAdvice | null {
    return this.#withAids(gear, aidsOf(this.#state));
  }

  /** Na jak dlouho vystačí modlitby a opasek, když bez nich souboj bezpečný není. Jinak null. */
  neededAidsLastMs(gear: GearAdvice, withFood: boolean): number | null {
    const lasts = aidsLast(gear.fight, gear.fight, this.#data, aidStock(this.#state));
    if (!Number.isFinite(lasts)) return null;
    const without = this.#withAids(gear, lastingOnly(gear.fight, this.#data));
    return without && this.isRiskier(without, gear, withFood) ? lasts : null;
  }

  /** Jestli má souboj riziko, které ten druhý nemá. */
  isRiskier(gear: GearAdvice, than: GearAdvice, withFood: boolean): boolean {
    const known = this.risks(than, withFood);
    return this.risks(gear, withFood).some((risk) => !known.includes(risk));
  }

  #withAids(gear: GearAdvice, aids: Aids): GearAdvice | null {
    if (isSameAids(aids, gear.fight)) return null;
    return this.#estimate({ ...gear, fight: { ...gear.fight, ...aids } });
  }

  #estimate(gear: GearAdvice, stance = gear.fight.player.stance): GearAdvice | null {
    const type = weaponType(gear.equipment, this.#data);
    const others = this.#state.stances.filter((entry) => entry.weaponType !== type);
    const stances = type ? [...others, { weaponType: type, stance }] : others;
    const state = { ...inOutfit(this.#state, gear), stances };
    const fight = estimateFight(state, this.#data, gear.fight.enemy, {
      other: this.#other,
      fights: AID_FIGHTS,
    });
    return fight && { ...gear, fight, safety: safetyOf(fight) };
  }

  /** Důvod, proč se k nepříteli teď nejde dostat. Null, když to jde. */
  locked({ id, requirements }: Enemy): string | null {
    const area = findArea(this.#data, id);
    if (!area) return "Je jen v dungeonu a ty appka zatím nepočítá.";
    const results = checkRequirements(
      [...area.requirements, ...requirements],
      this.#state,
      this.#data,
    );
    const status = combineStatuses(results.map((result) => result.status));
    if (status === "unmet") return `Oblast ${area.name} ještě nemáš odemčenou.`;
    return status === "unknown" ? `Nejde určit, jestli máš přístup do oblasti ${area.name}.` : null;
  }

  /** Kořist za jedno zabití včetně šance na dvojnásobek. */
  loot(enemy: Enemy, gear: GearAdvice) {
    const { fight } = gear;
    const state = inOutfit(this.#state, gear);
    const worn = collectOutfitBonuses(state, this.#data);
    const { style, stance } = fight.player;
    const area = findArea(this.#data, enemy.id) ?? null;
    const situation = situationOf(state, enemy, area, { id: stance, style });
    const bonuses = new CombatBonuses([...worn.active, ...this.#other.active], situation);
    const doubled = (stat: string) => 1 + Math.min(1, Math.max(0, bonuses.sum("Loot", stat)));
    const average = (range: { minQuantity: number; maxQuantity: number; chance: number }) =>
      ((range.minQuantity + range.maxQuantity) / 2) * range.chance;
    const items = doubled("ItemDoublingChance");
    const currencies = doubled("CurrencyDoublingChance");
    return [
      ...enemy.drops.map((drop) => ({ id: drop.item, quantity: average(drop) * items })),
      ...enemy.currencyRewards.map((reward) => ({
        id: reward.currency,
        quantity: average(reward) * currencies,
      })),
    ];
  }

  /** Runy a střelivo na jedno zabití. */
  uses(gear: GearAdvice): Quantity[] {
    const { fight } = gear;
    const enemy = this.#data.enemies.get(fight.enemy);
    if (!enemy) return [];
    const state = inOutfit(this.#state, gear);
    const area = findArea(this.#data, enemy.id) ?? null;
    const matched = matchFighters(state, this.#data, enemy, area, this.#other);
    return matched ? usesPerKill(matched, state, this.#data, fight.killTimeMs) : [];
  }

  /** Jídlo z banky, které při tomhle poškození vystačí nejdéle. */
  food({ fight }: Pick<GearAdvice, "fight">): EnemyAdvice["food"] {
    if (fight.damageTakenPerHour <= 0) return null;
    const [best] = this.#state.bank
      .flatMap(({ id, quantity }) => {
        const healing = this.#data.items.get(id)?.healing ?? 0;
        return healing > 0 && quantity > 0 ? [{ id, healing, total: healing * quantity }] : [];
      })
      .sort((a, b) => b.total - a.total || a.id.localeCompare(b.id));
    if (!best) return null;
    return {
      item: best.id,
      perHour: fight.damageTakenPerHour / best.healing,
      lastsForMs: (best.total / fight.damageTakenPerHour) * HOUR,
    };
  }

  /** Jídlo nasazené do boje. */
  wornFood({ fight }: Pick<GearAdvice, "fight">): EnemyAdvice["food"] {
    const worn = this.#state.food.find(({ entity }) => entity === COMBAT)?.item;
    const healing = (worn && this.#data.items.get(worn)?.healing) ?? 0;
    if (!worn || healing <= 0 || fight.damageTakenPerHour <= 0) return null;
    const quantity = this.#state.bank
      .filter(({ id }) => id === worn)
      .reduce((sum, entry) => sum + entry.quantity, 0);
    const perHour = fight.damageTakenPerHour / healing;
    return { item: worn, perHour, lastsForMs: (quantity / perHour) * HOUR };
  }

  /** Proč nejde bojovat bez dozoru. S `withFood` stačí, že postavu udrží naživu jídlo. */
  risks(gear: GearAdvice, withFood = false): string[] {
    const { fight, supplies } = gear;
    const risks: string[] = [];
    const isFed = withFood && needsFood(gear);
    if (needsFood(gear) && !withFood) {
      risks.push("Souboj s plným zdravím a bez jídla nemusíš přežít.");
    }
    if (fight.enemyEffects) risks.push("Nepřítel nebo oblast má efekty, které výpočet neumí.");
    const hit = fight.hardestHitTaken * (isFed ? HIT_RESERVE : 1);
    if (hit >= AUTO_EAT_THRESHOLD * fight.player.maxHitpoints) {
      risks.push("Nejtvrdší zásah tě může zabít dřív, než se postava sama nají.");
    }
    const food = this.food(gear);
    if (!food && fight.damageTakenPerHour > 0) risks.push(NO_FOOD);
    if (food && food.lastsForMs < MIN_IDLE_MS) risks.push(SHORT_FOOD);
    if (supplies && supplies.lastsForMs < MIN_IDLE_MS) {
      risks.push(SHORT_AMMO);
    }
    return risks;
  }
}

/** Souboj s plným zdravím, který postava bez jídla nemusí přežít. */
export const needsFood = ({ safety }: Pick<GearAdvice, "safety">): boolean => safety === "unsafe";

const NO_FOOD = "V bance nemáš žádné jídlo.";
const SHORT_FOOD = "Jídlo nevystačí ani na hodinu.";
const SHORT_AMMO = "Střelivo nebo runy nevystačí ani na hodinu.";
/** Rizika, která zmizí, když se zásoby doplní. */
export const SHORTAGES: readonly string[] = [NO_FOOD, SHORT_FOOD, SHORT_AMMO];

/** Doplní k sestavám, jestli s nimi jde bojovat bez dozoru. */
export function checkGear(report: GearReport, enemy: Enemy, scout: Scout): GearCheck {
  const idle = report.styles.map((gear) => ({
    style: gear.style,
    loadout: scout.loadout(gear),
    food: scout.food(gear),
    wornFood: scout.wornFood(gear),
    aidsLastMs: scout.neededAidsLastMs(gear, true),
    risks: scout.risks(gear),
  }));
  const recommended = idle.find(({ risks }) => risks.length === 0)?.style ?? null;
  return { ...report, idle, recommended, locked: scout.locked(enemy) };
}

/** Vybere nepřátele podle cíle. Nebezpečné oddělí i s důvodem. */
export function chooseEnemies(
  state: GameState,
  data: GameData,
  goal: EnemyGoal,
  scout = new Scout(state, data),
): EnemyReport {
  const report: EnemyReport = { goal, recommended: [], risky: [], unavailable: [] };
  const all = targets(state, data, goal);
  scout.survey(all.flatMap(({ enemy }) => (scout.locked(enemy) ? [] : enemy)));
  for (const { enemy, task } of all) {
    const locked = scout.locked(enemy);
    if (locked) {
      report.unavailable.push({ enemy: enemy.id, reason: locked });
      continue;
    }
    const gear = scout.gear(enemy.id);
    if (!gear) {
      const reason = "S tvým vybavením ho nejde porazit do hodiny.";
      report.unavailable.push({ enemy: enemy.id, reason });
      continue;
    }
    const valuePerHour = goalValue(goal, enemy, gear, scout, data);
    if (valuePerHour <= 0) {
      report.unavailable.push({ enemy: enemy.id, reason: "K tomuhle cíli nic nepřináší." });
      continue;
    }
    const wanted = task ? Math.max(0, task.total - task.killed) : 1;
    const timed = goal.type === "drop" || goal.type === "slayerTask";
    const risks = scout.risks(gear);
    const list = risks.length === 0 ? report.recommended : report.risky;
    list.push({
      enemy: enemy.id,
      gear,
      valuePerHour,
      estimatedMs: timed ? (wanted / valuePerHour) * HOUR : null,
      task,
      food: scout.food(gear),
      risks,
    });
  }
  const order = (a: EnemyAdvice, b: EnemyAdvice) =>
    (a.estimatedMs ?? 0) - (b.estimatedMs ?? 0) ||
    b.valuePerHour - a.valuePerHour ||
    a.enemy.localeCompare(b.enemy);
  report.recommended.sort(order);
  report.risky.sort(order);
  return report;
}

function targets(
  state: GameState,
  data: GameData,
  goal: EnemyGoal,
): { enemy: Enemy; task: SlayerTask | null }[] {
  if (goal.type === "slayerTask") {
    return state.slayerTasks.flatMap((task) => {
      const enemy = data.enemies.get(task.enemy);
      return enemy && task.killed < task.total ? [{ enemy, task }] : [];
    });
  }
  return [...data.enemies.values()]
    .filter(({ drops }) => goal.type !== "drop" || drops.some(({ item }) => item === goal.item))
    .map((enemy) => ({ enemy, task: null }));
}

function goalValue(
  goal: EnemyGoal,
  enemy: Enemy,
  gear: GearAdvice,
  scout: Scout,
  data: GameData,
): number {
  const { killsPerHour, experiencePerHour } = gear.fight;
  switch (goal.type) {
    case "xp":
      return experiencePerHour.reduce((sum, { value }) => sum + value, 0);
    case "slayerTask":
      return killsPerHour;
    case "drop":
      return (
        killsPerHour *
        scout
          .loot(enemy, gear)
          .reduce((sum, { id, quantity }) => sum + (id === goal.item ? quantity : 0), 0)
      );
    case "gp":
      return (
        killsPerHour *
        scout.loot(enemy, gear).reduce((sum, { id, quantity }) => {
          if (id === GOLD) return sum + quantity;
          const price = data.items.get(id)?.sellsFor;
          return sum + (price?.id === GOLD ? price.quantity * quantity : 0);
        }, 0)
      );
  }
}
