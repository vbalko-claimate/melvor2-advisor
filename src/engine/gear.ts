import type { FightEstimate, FightSafety, GearAdvice, GearReport } from "../contracts/advice.js";
import type { GameId, Quantity } from "../contracts/common.js";
import type {
  AttackStance,
  Bonuses,
  CombatArea,
  Enemy,
  EquipmentInfo,
  GameData,
  Item,
  Modifier,
  Requirement,
  Spell,
} from "../contracts/game-data.js";
import type { EquippedItem, GameState } from "../contracts/game-state.js";
import { AidChoice } from "./aids.js";
import { type BonusPool, collectOtherBonuses, scaleModifier } from "./bonuses.js";
import { isConditionMet, type Situation } from "./conditions.js";
import { threatsToPlayer } from "./effects.js";
import { estimateFight, findArea, roughFight } from "./fight.js";
import {
  COMBAT,
  FISTS,
  type Fighter,
  LIFESTEAL,
  type Matched,
  matchFighters,
  readEnemy,
  type Scope,
} from "./fighters.js";
import { ownedQuantities } from "./owned.js";
import { checkRequirements, combineStatuses } from "./requirements.js";

const WEAPON = "MelvorBase:Weapon" as GameId;
const AMMO = "MelvorBase:Ammo" as GameId;
/** S menší zásobou střeliva nebo run sestava za radu nestojí. */
const MIN_SUPPLY_MS = 10 * 60_000;
/** Šance na přežití, pod kterou sestava není bezpečná. */
const SAFE_SURVIVAL = 0.999;
/** Souboj delší než hodina za radu nestojí. */
const MAX_CYCLE_MS = 3_600_000;
/** Kolik rozpracovaných sestav se drží pro jednu zbraň, postoj a kouzlo. */
const MAX_FRONT = 1000;
/** Kolikrát se u vítěze projdou všechny sloty. Obvykle stačí dvakrát. */
const MAX_ROUNDS = 4;
/** Kvůli menšímu zlepšení nestojí za to měnit modlitbu nebo věc v opasku. */
const WORTH_AID = 0.03;
/** Kolik jich zbude, když zbrani dojde čas. */
const HURRIED_FRONT = 30;
/** Váhy obrany při přibližném výběru, od čistého útoku po vyváženou sestavu. */
const DEFENCE_WEIGHTS = [0.05, 1];
/** Vlastnosti, které zabíjení nezrychlí. */
const DEFENSIVE =
  /^protection$|^efekt .* attacked|Evasion|Protection|Resistance|Negation|Avoidance|DamageTaken|MaxHitpoints|ImmunityFrom|Lifesteal/;
/** Čas na skládání sestav. Zbytek dvousekundového limitu patří simulaci. */
const SEARCH_MS = 900;
/** Rychlé hledání počítá místo času kroky, aby stejný save dal pokaždé stejný výsledek. */
const SEARCH_STEPS = 300;
/** Kolik sestav jednoho stylu se zkusí krátkou a kolik plnou simulací. */
const SHORT_TRIALS = 48;
const SHORT_FIGHTS = 400;
const FULL_TRIALS = 4;
/** Stropy očekávaného poškození na jeden souboj, jako podíl zdraví. */
const CALM_LIMITS = [0.7, 0.5, 0.35, 0.25];

/** Zbraň s postojem, kouzlem a střelivem. K ní se hledá zbytek vybavení. */
interface Base {
  weapon: Item;
  equipment: EquipmentInfo;
  stance: AttackStance;
  spell: Spell | null;
  ammo: Item | null;
}

interface Assembly {
  items: ReadonlyMap<GameId, Item>;
  /** Příspěvky v pevném pořadí, vždy tak, že víc je lépe. */
  values: number[];
  /** Zvláštní útoky. Sestavy s různými útoky se neporovnávají. */
  attacks: string;
}

interface Candidate {
  state: GameState;
  cycleMs: number;
  damageShare: number;
}

interface Finalist {
  state: GameState;
  fight: FightEstimate;
  safety: FightSafety;
}
/** Bonusy, které prodlouží zásobu run. */
const RUNE_SAVINGS = new Set(["RunePreservationChance", "FlatRuneCost"]);
/** Rozdíl jen ze zaokrouhlení. */
const SAME = 1 + 1e-9;

/** Hodiny jdou podstrčit, aby šlo vypršení času otestovat. */
export interface GearOptions {
  now?: () => number;
  searchMs?: number;
  /** `quick` zkouší míň sestav a hodí se, když se počítá mnoho nepřátel najednou. */
  effort?: "full" | "quick";
  /** Bonusy mimo vybavení, viz `collectOtherBonuses`. */
  other?: BonusPool;
  /** Zkusí jen sestavy s tímhle kusem. Současné vybavení pak nepočítá. */
  wearing?: GameId;
  /** Hledá jen v jednom bojovém stylu. Současné vybavení pak nepočítá. */
  only?: GameId;
  /** Hledá jen v jednom postoji, takže i jen se zbraněmi, které ho umí. */
  stance?: GameId;
  /** O jaký podíl smí být nasazené vybavení pomalejší, aby se kvůli němu nemělo cenu převlékat. */
  tolerance?: number;
}

interface Effort {
  front: number;
  shortTrials: number;
  shortFights: number;
  fullTrials: number;
  fullFights?: number;
}
const EFFORTS: Record<"full" | "quick", Effort> = {
  full: {
    front: MAX_FRONT,
    shortTrials: SHORT_TRIALS,
    shortFights: SHORT_FIGHTS,
    fullTrials: FULL_TRIALS,
  },
  quick: { front: 30, shortTrials: 12, shortFights: 100, fullTrials: 1, fullFights: 1000 },
};

/** Najde nejlepší sestavu z vlastněných věcí pro každý styl. Null u neznámého nepřítele. */
export function bestGear(
  state: GameState,
  data: GameData,
  enemyId: GameId,
  {
    effort = "full",
    now = effort === "quick" ? counter() : () => performance.now(),
    searchMs = effort === "quick" ? SEARCH_STEPS : SEARCH_MS,
    other = collectOtherBonuses(state, data, COMBAT),
    wearing,
    stance,
    only = stance && data.combat.stances.get(stance)?.style,
    tolerance = 0,
  }: GearOptions = {},
): GearReport | null {
  const enemy = data.enemies.get(enemyId);
  const foe = enemy && readEnemy(data, enemy);
  if (!enemy || !foe) return null;
  const area = findArea(data, enemyId) ?? null;
  const owned = ownedItems(state, data);
  if (wearing) keepOnly(owned, data, wearing);
  const { bases, unavailable } = findBases(state, data, owned, wearing !== undefined);
  const count = [...bases.values()].reduce((sum, own) => sum + own.length, 0);
  if (only) {
    for (const style of bases.keys()) if (style !== only) bases.delete(style);
  }
  if (stance) {
    for (const [style, own] of bases) {
      const able = own.filter((base) => base.stance.id === stance);
      if (able.length > 0) bases.set(style, able);
      else bases.delete(style);
    }
  }
  // Styl dostane stejný díl hledání, jako kdyby se zkoušely všechny.
  const share = (only ? (bases.get(only)?.length ?? 0) : count) / Math.max(1, count);
  const clock = new Clock(now, searchMs * share, count * share);
  const search = new Search(state, data, enemy, foe, area, other, owned, clock, EFFORTS[effort]);
  const styles: GearAdvice[] = [];
  for (const [style, own] of bases) {
    const best = search.best(style, own, wearing ? null : tolerance);
    if (best) styles.push(best);
    else unavailable.push({ style, reason: hopelessReason(area) });
  }
  const { fullFights } = EFFORTS[effort];
  const limit = fullFights === undefined ? {} : { fights: fullFights };
  const current = wearing || only ? null : estimateFight(state, data, enemyId, { other, ...limit });
  styles.sort((a, b) => compareFights(a, b) || a.style.localeCompare(b.style));
  const [first] = styles;
  const kept = styles.findIndex(({ changes }) => changes.length === 0);
  if (first && kept > 0) {
    const [own] = styles.splice(kept, 1);
    if (own) styles.splice(isCloseTo(own, first, tolerance) ? 0 : kept, 0, own);
  }
  return {
    enemy: enemyId,
    styles,
    unavailable,
    current: current && { fight: current, safety: safetyOf(current) },
  };
}

/** Ve slotu daného kusu nenechá nic jiného. Hledání ho ale pořád může vynechat. */
function keepOnly({ byType }: Owned, data: GameData, wearing: GameId): void {
  const item = data.items.get(wearing);
  if (item?.equipment) byType.set(item.equipment.type, [item]);
}

const hopelessReason = (area: CombatArea | null) =>
  area && area.darkness > 0
    ? `V oblasti ${area.name} je tma a s tvým světlem nepřítele skoro nejde trefit.`
    : "Nepřítele s tvým vybavením nejde porazit do hodiny.";

function counter(): () => number {
  let steps = 0;
  return () => steps++;
}

/** Dělí čas mezi zbraně. Co jedna ušetří, zbude na další. */
class Clock {
  readonly #now: () => number;
  #left: number;
  #waiting: number;
  #deadline = 0;
  #started = 0;

  constructor(now: () => number, limitMs: number, count: number) {
    this.#now = now;
    this.#left = limitMs;
    this.#waiting = count;
  }

  start(): void {
    this.#started = this.#now();
    this.#deadline = this.#started + Math.max(0, this.#left) / Math.max(1, this.#waiting);
    this.#waiting -= 1;
  }

  get expired(): boolean {
    return this.#now() >= this.#deadline;
  }

  stop(): void {
    this.#left -= this.#now() - this.#started;
  }
}

class Search {
  readonly #state: GameState;
  readonly #data: GameData;
  readonly #enemy: Enemy;
  readonly #foe: Fighter;
  readonly #threats: ReadonlySet<GameId>;
  readonly #area: CombatArea | null;
  readonly #other: BonusPool;
  readonly #owned: Owned;
  readonly #aids: AidChoice;
  readonly #clock: Clock;
  readonly #effort: Effort;

  constructor(
    state: GameState,
    data: GameData,
    enemy: Enemy,
    foe: Fighter,
    area: CombatArea | null,
    other: BonusPool,
    owned: Owned,
    clock: Clock,
    effort: Effort,
  ) {
    this.#state = state;
    this.#data = data;
    this.#enemy = enemy;
    this.#foe = foe;
    this.#threats = threatsToPlayer(enemy, area, data);
    this.#area = area;
    this.#other = other;
    this.#owned = owned;
    this.#aids = new AidChoice(state, data);
    this.#clock = clock;
    this.#effort = effort;
  }

  /** Tolerance null znamená, že se na nasazené vybavení nemá brát ohled. */
  best(style: GameId, bases: Base[], tolerance: number | null): GearAdvice | null {
    const { shortTrials, shortFights, fullTrials, fullFights } = this.#effort;
    let exhaustive = true;
    const candidates = bases.flatMap((base) => {
      this.#clock.start();
      const { front, complete } = this.#combine(base);
      const rated = front.flatMap((entry) => this.#rough(base, entry) ?? []);
      this.#clock.stop();
      exhaustive &&= complete;
      return rated;
    });
    const finalists = (states: GameState[], count: number) =>
      sortFights(states.map((state) => ({ state, ...this.#fight(state, shortFights) })))
        .slice(0, count)
        .map(({ state }) => ({ state, ...this.#fight(state, fullFights) }));
    const tried = finalists(shortlist(candidates, shortTrials), fullTrials);
    const [worn] = tolerance === null ? [] : finalists(this.#worn(bases), 1);
    const [found] = sortFights(worn ? [worn, ...tried] : tried);
    const better = exhaustive || !found ? [] : this.#improved(found, fullFights);
    const [fastest] = sortFights(found ? [found, ...better] : []);
    const stays = worn && fastest && isCloseTo(worn, fastest, tolerance ?? 0);
    const winner = stays ? worn : fastest;
    if (!winner?.fight?.winnable) return null;
    const chosen = { ...winner, fight: winner.fight };
    const settled = this.#settle(chosen, tolerance !== null, fullFights);
    const { state, fight, safety } = this.#aided(settled, fullFights);
    return {
      style,
      equipment: state.equipment,
      changes: this.#changes(state.equipment),
      fight,
      safety,
      supplies: this.#supplies(state, fight),
      exhaustive,
    };
  }

  /**
   * Neúplné hledání mohlo lepší kus zahodit dřív, než se sestava složila celá. Proto se u vítěze
   * zkusí vyměnit každý slot zvlášť. Když souboj není bezpečný, jde hlavně o přežití.
   */
  #improved({ state, safety }: Tried, fights?: number): Tried[] {
    const firstGoal = safety === "unsafe" ? isCalmer : isFaster;
    const climbed = [this.#climb(state, firstGoal), this.#climb(state, isBetter)];
    return [...new Set(climbed)]
      .filter((next) => next !== state)
      .map((next) => ({ state: next, ...this.#fight(next, fights) }));
  }

  /** Vyměňuje kusy po jednom, dokud je co zlepšit. */
  #climb(start: GameState, isProgress: Progress): GameState {
    let best = start;
    let rated = this.#rate(best);
    for (let round = 0; rated && round < MAX_ROUNDS; round += 1) {
      const before = best;
      for (const { id: slot, type } of this.#data.combat.slots) {
        if (slot === WEAPON || slot === AMMO) continue;
        for (const item of [...(this.#owned.byType.get(type) ?? []), null]) {
          const next = withItem(best, slot, item?.id ?? null);
          const now = next && this.#rate(next);
          if (now && isProgress(now, rated)) [best, rated] = [next, now];
        }
      }
      if (best === before) break;
    }
    return best;
  }

  /**
   * K hotové sestavě vybere modlitby a věci do opasku. Co už hráč má zapnuté, zůstane, pokud to
   * vystačí, k něčemu to je a jiná volba není znatelně lepší.
   */
  #aided(winner: Finalist, fights?: number): Finalist {
    const kept = this.#useful(this.#aids.lasting(winner.state, winner.fight));
    const rerun = kept === winner.state ? null : { state: kept, ...this.#fight(kept, fights) };
    const start = rerun?.fight?.winnable ? { ...rerun, fight: rerun.fight } : winner;
    const goals = start.safety === "unsafe" ? [isCalmer, isFaster] : [isFaster];
    let best = start;
    for (const isProgress of goals) {
      const state = this.#climbAids(start, isProgress);
      if (state === start.state) continue;
      const { fight, safety } = this.#fight(state, fights);
      if (fight?.winnable && isWorthAid({ fight, safety }, best)) best = { state, fight, safety };
    }
    return best;
  }

  /** Vypne modlitby, které s tímhle nepřítelem nic nedělají, a jen by stály body. */
  #useful(state: GameState): GameState {
    let best = state;
    for (const id of state.prayers) {
      const modifiers = this.#data.prayers.get(id)?.bonuses.modifiers;
      const isKnown = modifiers?.every(({ stat, target, scope }) => {
        if (target?.entity !== COMBAT) return false;
        if (stat.name !== "AvoidanceChance") return ROUGHLY_KNOWN.has(stat.name);
        return scope.some(({ dimension, id }) => dimension === "Effect" && !this.#threats.has(id));
      });
      if (!isKnown) continue;
      const prayers = best.prayers.filter((own) => own !== id);
      const next = { ...best, prayers };
      if (this.#isAsGood(next, best)) best = next;
    }
    return best;
  }

  #climbAids({ state, fight }: Finalist, isProgress: Progress): GameState {
    let best = state;
    let rated = this.#rate(best);
    for (let round = 0; rated && round < MAX_ROUNDS; round += 1) {
      const before = best;
      // Ze všech možností vždycky ta nejlepší, slotů je málo a volby si konkurují.
      for (const next of this.#aids.changes(before, fight)) {
        const now = this.#rate(next);
        if (now && isProgress(now, rated)) [best, rated] = [next, now];
      }
      if (best === before) break;
    }
    return best;
  }

  #rate(state: GameState): Rough | null {
    const matched = this.#match(state);
    return matched && roughFight(matched, this.#data);
  }

  /**
   * Z kusů, které souboj nijak nemění, dá přednost šetřícím runy a potom těm, které už hráč má
   * na sobě. Šetření run hledání nesrovnává, na výsledek souboje vliv nemá.
   */
  #settle(winner: Finalist, prefersWorn: boolean, fights?: number): Finalist {
    const { fight } = winner;
    let best = winner.state;
    const lasts = (state: GameState) => this.#supplies(state, fight)?.lastsForMs ?? Infinity;
    const attempt = (state: GameState, accepts: (before: number, after: number) => boolean) => {
      if (this.#isAsGood(state, best) && accepts(lasts(best), lasts(state))) best = state;
    };
    if (best.spell) {
      for (const { items, tiers } of this.#data.setBonuses) {
        const saves = tiers.some(({ bonuses }) =>
          bonuses.modifiers.some(({ stat }) => RUNE_SAVINGS.has(stat.name)),
        );
        if (saves) attempt(this.#withItems(best, items), (before, after) => after > before);
      }
    }
    if (prefersWorn) {
      for (const { slot, from } of this.#changes(best.equipment)) {
        if (from && slot !== WEAPON && slot !== AMMO) {
          attempt(this.#withItems(best, [from], slot), (before, after) => after >= before);
        }
      }
    }
    if (best === winner.state) return winner;
    const settled = { state: best, ...this.#fight(best, fights) };
    // Hrubé srovnání nevidí všechny efekty, poslední slovo má celý souboj.
    if (!settled.fight || compareTried(winner, settled) < 0) return winner;
    return { ...settled, fight: settled.fight };
  }

  #isAsGood(state: GameState, than: GameState): boolean {
    const [next, before] = [this.#match(state), this.#match(than)];
    if (!next || !before) return false;
    const [a, b] = [roughFight(next, this.#data), roughFight(before, this.#data)];
    return (
      a.cycleMs <= b.cycleMs * SAME &&
      a.damageTaken <= b.damageTaken * SAME &&
      next.player.maxHitpoints >= before.player.maxHitpoints
    );
  }

  /** Vymění vlastněné kusy ve slotech, které nezabírá zbraň. */
  #withItems(state: GameState, items: readonly GameId[], only?: GameId): GameState {
    const equipment = state.equipment.map((entry) => {
      const { slot, occupiedByOtherSlot } = entry;
      const type = this.#data.combat.slots.find(({ id }) => id === slot)?.type;
      if (occupiedByOtherSlot || !type || (only && slot !== only)) return entry;
      const own = this.#owned.byType.get(type)?.find(({ id }) => items.includes(id));
      const isUsed = own && state.equipment.some(({ item }) => item === own.id);
      return own && !isUsed ? { ...entry, item: own.id, quantity: 1 } : entry;
    });
    return { ...state, equipment };
  }

  /** Nasazené vybavení ve všech postojích a kouzlech, která k jeho zbrani jdou použít. */
  #worn(bases: Base[]): GameState[] {
    const items = new Map<GameId, Item>();
    for (const { slot, item: id, occupiedByOtherSlot } of this.#state.equipment) {
      const item = id && !occupiedByOtherSlot ? this.#data.items.get(id) : undefined;
      if (item) items.set(slot, item);
    }
    const weapon = items.get(WEAPON)?.id ?? FISTS;
    const ammo = items.get(AMMO)?.id;
    return bases
      .filter((base) => base.weapon.id === weapon && (!base.ammo || base.ammo.id === ammo))
      .map((base) => this.#equip(base, items));
  }

  #fight(state: GameState, fights?: number) {
    const options = { other: this.#other, area: this.#area?.id ?? null };
    const limit = fights === undefined ? {} : { fights };
    const fight = estimateFight(state, this.#data, this.#enemy.id, { ...options, ...limit });
    return { fight, safety: fight ? safetyOf(fight) : ("unsafe" as const) };
  }

  /** Sestaví po slotech všechny kombinace, které jiná nepřekonává ve všem. */
  #combine(base: Base): { front: Assembly[]; complete: boolean } {
    const taken = new Set([WEAPON, ...base.equipment.occupiesSlots]);
    const slots = this.#data.combat.slots.filter(({ id }) => !taken.has(id) && id !== AMMO);
    const fixed = base.ammo ? [base.weapon, base.ammo] : [base.weapon];
    const foe = { ...this.#foe, threats: this.#threats };
    const { prayers, slayerTasks } = this.#state;
    const situation: Situation = {
      stance: base.stance,
      spell: base.spell?.id ?? null,
      enemy: this.#enemy.id,
      area: this.#area,
      prayers,
      slayerTasks,
      equipment: null,
    };
    // Bonus za obsazený slot dává smysl i kusu, který sám nic nepřidá.
    const wanted = new Set(
      this.#other.active.flatMap(({ modifier: { condition } }) =>
        condition?.type === "slotEquipped" ? [condition.slot] : [],
      ),
    );
    const filled = slots.filter(({ id }) => wanted.has(id)).map(({ type }) => type);
    const scale = new Scale(
      this.#state,
      this.#data,
      base,
      foe,
      this.#area,
      [...fixed, ...slots.flatMap(({ type }) => this.#owned.byType.get(type) ?? [])],
      situation,
      new Set(filled),
    );
    const start = new Map<GameId, Item>([[WEAPON, base.weapon]]);
    if (base.ammo) start.set(AMMO, base.ammo);
    let front: Assembly[] = [{ items: start, ...scale.measure(fixed) }];
    let complete = true;
    for (const { id, type } of slots) {
      const options = (this.#owned.byType.get(type) ?? []).map((item) => ({
        items: new Map([[id, item]]),
        ...scale.measure([item]),
      }));
      const empty: Assembly = { items: new Map(), ...scale.measure([]) };
      const useful = scale.prune([...options, empty]);
      const next = front.flatMap((entry) =>
        useful.flatMap((option) => {
          // Dva stejné sloty nesmí použít tentýž kus.
          const item = option.items.get(id);
          if (item && [...entry.items.values()].includes(item)) return [];
          return [
            {
              items: item ? new Map([...entry.items, [id, item]]) : entry.items,
              values: entry.values.map((value, index) => value + (option.values[index] ?? 0)),
              attacks: [entry.attacks, option.attacks].filter(Boolean).join(),
            },
          ];
        }),
      );
      const pruned = scale.prune(next, () => this.#clock.expired);
      const limit = this.#clock.expired ? HURRIED_FRONT : this.#effort.front;
      if (pruned.length > limit) complete = false;
      front = pruned.length > limit ? scale.strongest(pruned, limit) : pruned;
    }
    return { front, complete };
  }

  #rough(base: Base, { items }: Assembly): Candidate | null {
    const state = this.#equip(base, items);
    const matched = this.#match(state);
    if (!matched) return null;
    const { cycleMs, damageTaken } = roughFight(matched, this.#data);
    if (cycleMs > MAX_CYCLE_MS) return null;
    return { state, cycleMs, damageShare: damageTaken / matched.player.maxHitpoints };
  }

  #match(state: GameState): Matched | null {
    return matchFighters(state, this.#data, this.#enemy, this.#area, this.#other);
  }

  #equip(base: Base, items: ReadonlyMap<GameId, Item>): GameState {
    const occupied = new Set(base.equipment.occupiesSlots);
    const equipment = this.#data.combat.slots.map(({ id: slot }): EquippedItem => {
      if (occupied.has(slot)) {
        return { slot, item: base.weapon.id, quantity: 0, occupiedByOtherSlot: true };
      }
      const item = items.get(slot);
      if (!item || item.id === FISTS) {
        return { slot, item: null, quantity: 0, occupiedByOtherSlot: false };
      }
      const quantity = item.equipment?.ammoType ? (this.#owned.quantity.get(item.id) ?? 1) : 1;
      return { slot, item: item.id, quantity, occupiedByOtherSlot: false };
    });
    const { weaponType } = base.equipment;
    const others = this.#state.stances.filter((entry) => entry.weaponType !== weaponType);
    return {
      ...this.#state,
      equipment,
      stances: weaponType ? [...others, { weaponType, stance: base.stance.id }] : others,
      spell: base.spell?.id ?? null,
    };
  }

  #changes(equipment: EquippedItem[]): GearAdvice["changes"] {
    const worn = (list: EquippedItem[], slot: GameId) => {
      const entry = list.find((own) => own.slot === slot);
      return entry && !entry.occupiedByOtherSlot ? entry.item : null;
    };
    return this.#data.combat.slots.flatMap(({ id: slot }) => {
      const from = worn(this.#state.equipment, slot);
      const to = worn(equipment, slot);
      return from === to ? [] : [{ slot, from, to }];
    });
  }

  /** Na jak dlouho vystačí střelivo nebo runy, včetně prodlev mezi souboji. */
  #supplies(state: GameState, fight: FightEstimate): GearAdvice["supplies"] {
    const matched = this.#match(state);
    if (!matched) return null;
    const uses = usesPerAttack(matched, state, this.#data);
    const { player } = matched;
    const attackMs = attackCycleMs(matched, this.#data);
    const cycle =
      (fight.killTimeMs + fight.spawnMs) / Math.max(fight.killTimeMs, player.attackIntervalMs);
    const [first] = uses
      .map(({ item, perAttack }) => {
        const attacks = (this.#owned.quantity.get(item) ?? 0) / perAttack;
        return { item, lastsForMs: attacks * attackMs * cycle };
      })
      .sort((a, b) => a.lastsForMs - b.lastsForMs);
    return first ?? null;
  }
}

/** Runy a střelivo na jeden útok. */
function usesPerAttack(
  matched: Matched,
  state: GameState,
  data: GameData,
): { item: GameId; perAttack: number }[] {
  const { bonuses } = matched;
  const uses: { item: GameId; perAttack: number }[] = [];
  const spell = state.spell ? data.combat.spells.get(state.spell) : undefined;
  for (const { id, quantity } of spell?.runes ?? []) {
    const flat = bonuses.sum("MagicSpells", "FlatRuneCost", {
      Rune: id,
      Spell: spell?.id ?? null,
    });
    const scope = { Element: spell?.element ?? null };
    const saved = bonuses.sum("MagicSpells", "RunePreservationChance", scope);
    uses.push({ item: id, perAttack: Math.max(0, quantity + flat) * Math.max(0, 1 - saved) });
  }
  const worn = state.equipment.filter(({ occupiedByOtherSlot }) => !occupiedByOtherSlot);
  for (const { item: id } of worn) {
    const ammoType = id ? data.items.get(id)?.equipment?.ammoType : null;
    if (!id || !ammoType) continue;
    const saved = bonuses.sum("Player", "AmmoPreservationChance", { AmmoType: ammoType });
    uses.push({
      item: id,
      perAttack: hitsPerAttack(matched, data) * Math.max(0, 1 - saved),
    });
  }
  return uses.filter(({ perAttack }) => perAttack > 0);
}

/** Runy a střelivo na jedno zabití. */
export function usesPerKill(
  matched: Matched,
  state: GameState,
  data: GameData,
  killTimeMs: number,
): Quantity[] {
  const attacks =
    Math.max(killTimeMs, matched.player.attackIntervalMs) / attackCycleMs(matched, data);
  return usesPerAttack(matched, state, data).map(({ item, perAttack }) => ({
    id: item,
    quantity: perAttack * attacks,
  }));
}

function hitsPerAttack({ player }: Matched, { combat }: GameData): number {
  return player.attacks.reduce((sum, { attack, chance }) => {
    const hits = combat.attacks.get(attack)?.hits.length ?? 1;
    return sum + chance * (hits - 1);
  }, 1);
}

function attackCycleMs({ player }: Matched, { combat }: GameData): number {
  return player.attacks.reduce((sum, { attack, chance }) => {
    const [, ...next] = combat.attacks.get(attack)?.hits ?? [];
    return sum + chance * next.reduce((total, { delayMs }) => total + delayMs, 0);
  }, player.attackIntervalMs);
}

/** Bonusy, které vidí i hrubý odhad. Jen u nich z něj jde poznat, že jsou k ničemu. */
const ROUGHLY_KNOWN = new Set([
  "FlatCombatStatValue",
  "FlatCriticalHitChance",
  "FlatCriticalHitMultiplier",
  "FlatHitChance",
  "FlatLight",
  "FlatPowerRating",
  "FlatProtectionRating",
  "MinHitBasedOnMaxHit",
  "PercentAccuracyRating",
  "PercentAttackInterval",
  "PercentEvasionRating",
  "PercentMaxHit",
]);

/** Jak se stat počítá: čí je a jestli se řídí vlastním stylem, nebo stylem soupeře. */
type Direction = { better: 1 | -1; by: "own" | "foe" };
const more = { better: 1, by: "own" } as const;
const less = { better: -1, by: "own" } as const;
/** Bonusy, které výpočet souboje používá. Ostatní na výběr sestavy vliv nemají. */
const DIRECTIONS: Record<string, Direction> = {
  AttackDamageNegationChance: more,
  AvoidanceChance: more,
  DoubleWardDamageChance: more,
  FlatAttackInterval: less,
  FlatCombatLevel: more,
  FlatCombatStatValue: more,
  FlatCriticalHitChance: more,
  FlatCriticalHitMultiplier: more,
  FlatDarkness: less,
  FlatEvasionRating: { better: 1, by: "foe" },
  FlatHitChance: more,
  FlatLight: more,
  FlatMaxHit: more,
  FlatMaxHitpoints: more,
  FlatMinHit: more,
  FlatPowerRating: more,
  FlatProtectionRating: more,
  FlatResistance: { better: 1, by: "foe" },
  FlatSpawnInterval: less,
  ImmunityFrom: { better: 1, by: "foe" },
  MaxHitCombatTriangle: more,
  MinHitBasedOnMaxHit: more,
  PercentAccuracyRating: more,
  PercentAttackInterval: less,
  PercentAttackReflect: more,
  PercentCombatStatValue: more,
  PercentDamageTaken: less,
  PercentDarkness: less,
  PercentEvasionRating: { better: 1, by: "foe" },
  PercentMaxHit: more,
  PercentMaxHitpoints: more,
  PercentPowerRating: more,
  PercentProtectionRating: more,
  PercentResistance: { better: 1, by: "foe" },
  PercentSpawnInterval: less,
  ResistanceCombatTriangle: { better: 1, by: "foe" },
};

/**
 * Převádí kusy vybavení na čísla, která se dají sčítat a porovnávat. Porovnává jen to, co na
 * souboj s daným nepřítelem má vliv.
 */
class Scale {
  readonly #state: GameState;
  readonly #data: GameData;
  readonly #own: Scope;
  readonly #against: Scope;
  /** Statů, na kterých záleží, je jen pár. U intervalu útoku je méně lépe. */
  readonly #stats: Map<GameId, 1 | -1>;
  readonly #power: GameId | null;
  readonly #protection: GameId | null;
  /** Efekty, které můžou přijít na postavu. Obrana proti jiným je tu k ničemu. */
  readonly #threats: ReadonlySet<GameId>;
  readonly #dark: boolean;
  readonly #situation: Situation;
  /** Typy vybavení, u kterých záleží i na tom, že je slot obsazený. */
  readonly #filled: ReadonlySet<GameId>;
  readonly #sets: ReadonlySet<GameId>[];
  readonly #keys = new Map<string, number>();
  /** Osy, které jen chrání postavu. */
  readonly #defensive = new Set<number>();
  readonly #setSigns: (readonly (1 | -1)[])[];

  constructor(
    state: GameState,
    data: GameData,
    { equipment, stance, spell }: Base,
    foe: Fighter & { threats: ReadonlySet<GameId> },
    area: CombatArea | null,
    items: Item[],
    situation: Situation,
    filled: ReadonlySet<GameId>,
  ) {
    this.#situation = situation;
    this.#filled = filled;
    this.#state = state;
    this.#data = data;
    const element = spell?.element ?? equipment.element;
    const damageType = equipment.damageType;
    this.#own = { CombatStyle: stance.style, AttackStance: stance.id, Element: element };
    this.#against = {
      CombatStyle: foe.stance.style,
      AttackStance: foe.stance.id,
      Element: foe.element,
    };
    this.#power = damageType;
    this.#protection = foe.damageType;
    this.#threats = foe.threats;
    this.#dark = (area?.darkness ?? 0) > 0;
    const style = data.combat.styles.get(stance.style);
    const formula = style?.maxHit;
    this.#stats = new Map<GameId, 1 | -1>([
      [stance.accuracyStat, 1],
      [foe.stance.evasionStat, 1],
      [LIFESTEAL, 1],
    ]);
    if (formula) this.#stats.set(formula.stat, 1);
    if (formula?.type === "spell") this.#stats.set(formula.bonusStat, 1);
    if (style) {
      this.#stats.set(style.armourStat, 1).set(style.wardStat, 1).set(style.intervalStat, -1);
    }
    // Set má smysl, jen když se z vlastněných kusů dá složit aspoň první stupeň.
    const known = new Set(items.map(({ id }) => id));
    const sets = data.setBonuses.filter(({ items: parts, tiers }) => {
      const count = parts.filter((id) => known.has(id)).length;
      return tiers.some(({ itemCount }) => count >= itemCount);
    });
    this.#sets = sets.map(({ items: parts }) => new Set(parts));
    this.#setSigns = sets.map(({ tiers }) => {
      const harmful = tiers.some(({ bonuses }) =>
        [...this.#modifiers(bonuses)].some(([, value]) => value < 0),
      );
      return harmful ? [1, -1] : [1];
    });
    // Osy musí být známé předem, aby měly všechny součty stejnou délku.
    for (const item of items) for (const [key] of this.#contributions(item)) this.#key(key);
    const guards = [foe.stance.evasionStat, style?.armourStat, style?.wardStat];
    for (const [key, index] of this.#keys) {
      const guarding = guards.some((stat) => stat && key.includes(stat));
      if (guarding || DEFENSIVE.test(key)) this.#defensive.add(index);
    }
  }

  measure(items: Item[]): Pick<Assembly, "values" | "attacks"> {
    const values = new Array<number>(this.#keys.size).fill(0);
    for (const item of items) {
      for (const [key, value] of this.#contributions(item)) {
        const index = this.#key(key);
        values[index] = (values[index] ?? 0) + value;
      }
    }
    for (const [index, parts] of this.#sets.entries()) {
      const count = items.filter(({ id }) => parts.has(id)).length;
      for (const sign of this.#setSigns[index] ?? []) values.push(count * sign);
    }
    const attacks = items.flatMap(({ equipment }) =>
      (equipment?.attacks ?? []).map(({ attack, chance }) => `${attack}=${chance}`),
    );
    return { values, attacks: attacks.join() };
  }

  /** Vyřadí sestavy, které jiná překonává nebo vyrovnává ve všem. */
  prune(entries: Assembly[], expired = () => false): Assembly[] {
    const differing = this.#differing(entries);
    const sums = new Map(entries.map((entry) => [entry, total(entry.values)]));
    const sorted = [...entries].sort((a, b) => (sums.get(b) ?? 0) - (sums.get(a) ?? 0));
    const kept: Assembly[] = [];
    for (const [index, entry] of sorted.entries()) {
      // Bez času se zbytek nechá neporovnaný a vybere se z něj přibližně.
      if (index % 64 === 63 && expired()) return [...kept, ...sorted.slice(index)];
      if (!kept.some((better) => covers(better, entry, differing))) kept.push(entry);
    }
    return kept;
  }

  /** Osy, ve kterých se sestavy vůbec liší. Ostatní není třeba porovnávat. */
  #differing(entries: Assembly[]): number[] {
    const first = entries[0]?.values ?? [];
    return first.flatMap((value, index) =>
      entries.some(({ values }) => values[index] !== value) ? [index] : [],
    );
  }

  /**
   * Přibližný výběr, když je sestav moc: součet vlastností vztažených k jejich rozsahu. Proti
   * slabému nepříteli rozhoduje útok a proti silnému obrana, proto se střídavě berou sestavy
   * z pořadí, která obraně dávají různou váhu.
   */
  strongest(entries: Assembly[], limit: number): Assembly[] {
    const width = entries[0]?.values.length ?? 0;
    const ranges = Array.from({ length: width }, (_, index) => {
      const column = entries.map(({ values }) => values[index] ?? 0);
      const low = column.reduce((a, b) => Math.min(a, b));
      return { low, size: column.reduce((a, b) => Math.max(a, b)) - low };
    });
    const ranked = DEFENCE_WEIGHTS.map((weight) => {
      const score = ({ values }: Assembly) =>
        ranges.reduce((sum, { low, size }, index) => {
          if (size <= 0) return sum;
          const share = ((values[index] ?? 0) - low) / size;
          return sum + share * (this.#defensive.has(index) ? weight : 1);
        }, 0);
      return entries
        .map((entry) => ({ entry, score: score(entry) }))
        .sort((a, b) => b.score - a.score);
    });
    const picked = new Set<Assembly>();
    for (let place = 0; place < entries.length; place += 1) {
      for (const order of ranked) {
        const entry = order[place]?.entry;
        if (entry) picked.add(entry);
        if (picked.size >= limit) return [...picked];
      }
    }
    return [...picked];
  }

  #key(key: string): number {
    const known = this.#keys.get(key);
    if (known !== undefined) return known;
    this.#keys.set(key, this.#keys.size);
    return this.#keys.size - 1;
  }

  *#contributions({ equipment }: Item): Generator<[string, number]> {
    if (!equipment) return;
    for (const { id, quantity } of equipment.stats) {
      const better = this.#stats.get(id);
      if (better) yield [`stat ${id}`, better * quantity];
    }
    for (const { id, quantity } of equipment.ratings.power) {
      if (id === this.#power) yield ["power", quantity];
    }
    for (const { id, quantity } of equipment.ratings.protection) {
      if (id === this.#protection) yield ["protection", quantity];
    }
    if (this.#filled.has(equipment.type)) yield [`obsazený ${equipment.type}`, 1];
    yield* this.#modifiers(equipment.bonuses);
    for (const { effect, trigger, to, chance, turns, condition } of equipment.bonuses.effects) {
      if (condition && !isConditionMet(condition, this.#situation)) continue;
      yield [`efekt ${effect} ${trigger} ${to} ${turns ?? ""}`, chance];
    }
  }

  *#modifiers({ modifiers }: Bonuses): Generator<[string, number]> {
    for (const modifier of modifiers) {
      const { stat, target, scope } = modifier;
      const rule = DIRECTIONS[stat.name];
      const scaled = scaleModifier(modifier, this.#state);
      if (!rule || target?.entity !== COMBAT || scaled.unsupportedCondition) continue;
      if (scaled.condition && !isConditionMet(scaled.condition, this.#situation)) continue;
      if (!this.#dark && /Light|Darkness/.test(stat.name)) continue;
      if (!scope.every((entry) => this.#matters(entry, rule))) continue;
      const subject = scope.find(({ dimension }) => /^Combat(Stat|Level)$/.test(dimension))?.id;
      const inverted = subject && this.#stats.get(subject) === -1 ? -1 : 1;
      // Co pomáhá nepříteli, škodí postavě.
      const side = target.component === "Enemy" ? -1 : 1;
      const value = scaled.value * rule.better * inverted * side;
      const effect = scope.find(({ dimension }) => dimension === "Effect")?.id;
      const key = `${target.component} ${stat.name} ${subject ?? effect ?? ""}`;
      yield [key, value];
      // Procenta ze záporného statu škodí, proto se porovnávají jen se stejnou hodnotou.
      if (stat.name === "PercentCombatStatValue") yield [`${key} opačně`, -value];
    }
  }

  #matters({ dimension, id }: Modifier["scope"][number], { by }: Direction): boolean {
    if (dimension === "CombatLevel") return true;
    if (dimension === "Effect") return this.#threats.has(id);
    if (dimension === "CombatStat") return this.#stats.has(id) || !this.#data.combat.stats.has(id);
    if (dimension === "DamageType") return id === this.#power || id === this.#protection;
    const scope = by === "own" ? this.#own : this.#against;
    return scope[dimension as keyof Scope] === id;
  }
}

function covers(better: Assembly, entry: Assembly, axes: number[]): boolean {
  if (better.attacks !== entry.attacks) return false;
  for (const index of axes) {
    if ((better.values[index] ?? 0) < (entry.values[index] ?? 0) - 1e-9) return false;
  }
  return true;
}

const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

interface Owned {
  /** Kusy podle typu vybavení, na které hráč má požadavky. */
  byType: Map<GameId, Item[]>;
  quantity: ReadonlyMap<GameId, number>;
}

/** Vlastněné kusy, na které má hráč požadavky. */
function ownedItems(state: GameState, data: GameData): Owned {
  const quantity = ownedQuantities(state);
  const byType = new Map<GameId, Item[]>();
  for (const [id, count] of [...quantity].sort(([a], [b]) => a.localeCompare(b))) {
    const item = data.items.get(id);
    if (!item?.equipment || count <= 0) continue;
    if (!isMet(item.equipment.requirements, state, data)) continue;
    const { type } = item.equipment;
    byType.set(type, [...(byType.get(type) ?? []), item]);
  }
  return { byType, quantity };
}

function findBases(state: GameState, data: GameData, { byType, quantity }: Owned, armed: boolean) {
  const { combat } = data;
  const bases = new Map<GameId, Base[]>([...combat.styles.keys()].map((style) => [style, []]));
  const lacking = new Set<GameId>();
  const fists = data.items.get(FISTS);
  const weapons = byType.get(WEAPON) ?? [];
  for (const weapon of fists && !armed ? [...weapons, fists] : weapons) {
    const { equipment } = weapon;
    if (!equipment?.weaponType) continue;
    for (const id of combat.weaponStances.get(equipment.weaponType) ?? []) {
      const stance = combat.stances.get(id);
      const style = stance && combat.styles.get(stance.style);
      if (!stance || !style) continue;
      const own = bases.get(stance.style);
      const spells = style.usesSpells ? castableSpells(state, data, equipment, quantity) : [null];
      const ammo = usableAmmo(weapon, equipment, style.intervalStat, byType, quantity);
      if (spells.length === 0 || ammo.length === 0) lacking.add(stance.style);
      for (const spell of spells) {
        own?.push(...ammo.map((item) => ({ weapon, equipment, stance, spell, ammo: item })));
      }
    }
  }
  const unavailable: GearReport["unavailable"] = [];
  for (const [style, own] of bases) {
    if (own.length > 0) continue;
    bases.delete(style);
    const reason = lacking.has(style)
      ? "Na použitelné zbraně nemáš střelivo nebo runy aspoň na 10 minut."
      : "Nemáš zbraň, na kterou máš úroveň.";
    unavailable.push({ style, reason });
  }
  return { bases, unavailable };
}

/** `[null]` znamená, že zbraň střelivo nepotřebuje, prázdný seznam, že na ni žádné není. */
function usableAmmo(
  weapon: Item,
  { requiredAmmoType, ammoType, stats }: EquipmentInfo,
  intervalStat: GameId,
  byType: Owned["byType"],
  quantity: Owned["quantity"],
): (Item | null)[] {
  if (!requiredAmmoType) return [null];
  const interval = stats.find(({ id }) => id === intervalStat)?.quantity ?? 0;
  const lasts = ({ id }: Item) => (quantity.get(id) ?? 0) * interval >= MIN_SUPPLY_MS;
  // Bumerang nebo oštěp je střelivem sám sobě.
  if (ammoType === requiredAmmoType) return lasts(weapon) ? [null] : [];
  return (byType.get(AMMO) ?? []).filter(
    (item) => item.equipment?.ammoType === requiredAmmoType && lasts(item),
  );
}

/** Kouzla živlu zbraně, na která jsou požadavky i runy. Slabší se stejným útokem vynechá. */
function castableSpells(
  state: GameState,
  { combat, ...data }: GameData,
  { element, stats, bonuses }: EquipmentInfo,
  quantity: Owned["quantity"],
): Spell[] {
  const interval = Math.max(
    1,
    ...stats.filter(({ id }) => isInterval(id, combat)).map((s) => s.quantity),
  );
  const saved = (rune: GameId) =>
    bonuses.modifiers
      .filter(({ stat, scope, condition, unsupportedCondition }) => {
        if (stat.name !== "FlatRuneCost" || condition || unsupportedCondition) return false;
        return scope.every(({ dimension, id }) => dimension === "Rune" && id === rune);
      })
      .reduce((sum, { value }) => sum + value, 0);
  const castable = [...combat.spells.values()].filter(
    (spell) =>
      (element === null || spell.element === element) &&
      isMet(spell.requirements, state, { combat, ...data }) &&
      spell.runes.every(({ id, quantity: cost }) => {
        const attacks = (quantity.get(id) ?? 0) / Math.max(0, cost + saved(id));
        return cost + saved(id) <= 0 || attacks * interval >= MIN_SUPPLY_MS;
      }),
  );
  // Kouzlo, které zbraň sama posiluje, se podle základní síly vyřadit nesmí.
  const boosted = new Set(
    bonuses.modifiers.flatMap(({ condition }) =>
      condition?.type === "spell" ? [condition.spell] : [],
    ),
  );
  const comparable = (spell: Spell) => spell.stats.length === 1 && isEmptyRating(spell);
  return castable.filter(
    (spell) =>
      !castable.some((better) => {
        const [mine] = spell.stats;
        const [theirs] = better.stats;
        return (
          comparable(spell) &&
          !boosted.has(spell.id) &&
          comparable(better) &&
          better.attack === spell.attack &&
          better.element === spell.element &&
          theirs?.id === mine?.id &&
          (theirs?.quantity ?? 0) > (mine?.quantity ?? 0)
        );
      }),
  );
}

const isEmptyRating = ({ ratings }: Spell) =>
  ratings.power.length === 0 && ratings.protection.length === 0;

const isInterval = (id: GameId, { styles }: GameData["combat"]) =>
  [...styles.values()].some(({ intervalStat }) => intervalStat === id);

const isMet = (requirements: Requirement[], state: GameState, data: GameData) =>
  combineStatuses(checkRequirements(requirements, state, data).map(({ status }) => status)) ===
  "met";

type Rough = ReturnType<typeof roughFight>;
type Progress = (now: Rough, before: Rough) => boolean;
/** Nesmí se zhoršit ani rychlost, ani poškození. */
const isBetter = (now: Rough, before: Rough) =>
  now.cycleMs <= before.cycleMs * SAME &&
  now.damageTaken <= before.damageTaken * SAME &&
  (now.cycleMs * SAME < before.cycleMs || now.damageTaken * SAME < before.damageTaken);
const isFaster = (now: Rough, before: Rough) =>
  now.cycleMs * SAME < before.cycleMs || isBetter(now, before);
const isCalmer = (now: Rough, before: Rough) =>
  now.damageTaken * SAME < before.damageTaken || isBetter(now, before);

/** Null, když je slot zabraný zbraní, kus už v něm je nebo ho postava nosí jinde. */
function withItem(state: GameState, slot: GameId, item: GameId | null): GameState | null {
  const entry = state.equipment.find((own) => own.slot === slot);
  if (!entry || entry.occupiedByOtherSlot || entry.item === item) return null;
  if (item && state.equipment.some((own) => own.item === item)) return null;
  const next = { slot, item, quantity: item ? 1 : 0, occupiedByOtherSlot: false };
  return { ...state, equipment: state.equipment.map((own) => (own === entry ? next : own)) };
}

/** Nejrychlejší sestavy a k nim nejrychlejší z těch, které podle odhadu nejspíš přežijí. */
function shortlist(candidates: Candidate[], trials: number): GameState[] {
  const bySpeed = [...candidates].sort(
    (a, b) => a.cycleMs - b.cycleMs || a.damageShare - b.damageShare,
  );
  const share = Math.floor(trials / (CALM_LIMITS.length + 2));
  const picked = new Set<Candidate>(bySpeed.slice(0, share));
  // Čím nižší strop očekávaného poškození, tím větší rezerva na smůlu.
  for (const limit of CALM_LIMITS) {
    const calm = bySpeed.filter(({ damageShare }) => damageShare <= limit);
    for (const candidate of calm.slice(0, share)) picked.add(candidate);
  }
  const toughest = [...candidates].sort((a, b) => a.damageShare - b.damageShare);
  for (const candidate of toughest.slice(0, share)) picked.add(candidate);
  return [...picked].map(({ state }) => state);
}

interface Tried {
  state: GameState;
  fight: FightEstimate | null;
  safety: FightSafety;
}

const sortFights = (tried: Tried[]) => [...tried].sort(compareTried);

function compareTried(a: Tried, b: Tried): number {
  if (!a.fight || !b.fight) return Number(!a.fight) - Number(!b.fight);
  return compareFights({ fight: a.fight, safety: a.safety }, { fight: b.fight, safety: b.safety });
}

type Rated = Pick<GearAdvice, "fight" | "safety">;

/** Přežití má přednost. Mezi sestavami, které přežijí, rozhoduje rychlost a pak poškození. */
export function compareFights(a: Rated, b: Rated): number {
  const unsafe = Number(a.safety === "unsafe") - Number(b.safety === "unsafe");
  if (unsafe !== 0) return unsafe;
  if (a.safety === "unsafe" && a.fight.survivalChance !== b.fight.survivalChance) {
    return b.fight.survivalChance - a.fight.survivalChance;
  }
  return (
    b.fight.killsPerHour - a.fight.killsPerHour ||
    a.fight.damageTakenPerKill - b.fight.damageTakenPerKill
  );
}

/** Jestli se kvůli tomu vyplatí měnit modlitby nebo opasek. */
function isWorthAid(now: Rated, before: Rated): boolean {
  const [wasUnsafe, isUnsafe] = [before.safety === "unsafe", now.safety === "unsafe"];
  if (wasUnsafe !== isUnsafe) return wasUnsafe;
  const faster = now.fight.killsPerHour / before.fight.killsPerHour;
  if (!isUnsafe) return faster >= 1 + WORTH_AID;
  const hurt = now.fight.damageTakenPerKill / Math.max(1, before.fight.damageTakenPerKill);
  return (
    now.fight.survivalChance >= before.fight.survivalChance + WORTH_AID ||
    (hurt <= 1 - WORTH_AID && faster >= 1 - WORTH_AID) ||
    (faster >= 1 + WORTH_AID && hurt <= 1)
  );
}

/** Jestli je sestava stejně bezpečná a pomalejší nejvýš o danou toleranci. */
function isCloseTo(
  own: { fight: FightEstimate | null; safety: FightSafety },
  best: { fight: FightEstimate | null; safety: FightSafety },
  tolerance: number,
): boolean {
  if (!own.fight || !best.fight || own.safety === "unsafe" || own.safety !== best.safety) {
    return false;
  }
  return own.fight.killsPerHour >= best.fight.killsPerHour * (1 - tolerance);
}

/** S efekty nepřítele, které výpočet neumí, za bezpečný souboj neručí. */
export function safetyOf(fight: FightEstimate): FightSafety {
  if (!fight.winnable || fight.survivalChance < SAFE_SURVIVAL) return "unsafe";
  return fight.enemyEffects ? "unknown" : "safe";
}
