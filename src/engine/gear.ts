import type { FightEstimate, FightSafety, GearAdvice, GearReport } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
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
import { type BonusPool, collectOtherBonuses, scaleModifier } from "./bonuses.js";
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
/** Kolik jich zbude, když zbrani dojde čas. */
const HURRIED_FRONT = 30;
/** Čas na skládání sestav. Zbytek dvousekundového limitu patří simulaci. */
const SEARCH_MS = 900;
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
    now = () => performance.now(),
    searchMs = SEARCH_MS,
    effort = "full",
    other = collectOtherBonuses(state, data, COMBAT),
    wearing,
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
  const clock = new Clock(now, searchMs, count);
  const search = new Search(state, data, enemy, foe, area, other, owned, clock, EFFORTS[effort]);
  const styles: GearAdvice[] = [];
  for (const [style, own] of bases) {
    const best = search.best(style, own);
    if (best) styles.push(best);
    else unavailable.push({ style, reason: hopelessReason(area) });
  }
  const { fullFights } = EFFORTS[effort];
  const limit = fullFights === undefined ? {} : { fights: fullFights };
  const current = wearing ? null : estimateFight(state, data, enemyId, { other, ...limit });
  return {
    enemy: enemyId,
    styles: styles.sort((a, b) => compareFights(a, b) || a.style.localeCompare(b.style)),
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
    this.#clock = clock;
    this.#effort = effort;
  }

  best(style: GameId, bases: Base[]): GearAdvice | null {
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
    const tried = shortlist(candidates, shortTrials).map((state) => ({
      state,
      ...this.#fight(state, shortFights),
    }));
    const [winner] = sortFights(tried)
      .slice(0, fullTrials)
      .map(({ state }) => ({ state, ...this.#fight(state, fullFights) }))
      .sort(compareTried);
    if (!winner?.fight?.winnable) return null;
    const { state, fight, safety } = winner;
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
    const scale = new Scale(this.#state, this.#data, base, foe, this.#area, [
      ...fixed,
      ...slots.flatMap(({ type }) => this.#owned.byType.get(type) ?? []),
    ]);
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
    const { bonuses, player } = matched;
    const uses: { item: GameId; perAttack: number }[] = [];
    const spell = state.spell ? this.#data.combat.spells.get(state.spell) : undefined;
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
      const ammoType = id ? this.#data.items.get(id)?.equipment?.ammoType : null;
      if (!id || !ammoType) continue;
      const saved = bonuses.sum("Player", "AmmoPreservationChance", { AmmoType: ammoType });
      uses.push({
        item: id,
        perAttack: hitsPerAttack(matched, this.#data) * Math.max(0, 1 - saved),
      });
    }
    const attackMs = attackCycleMs(matched, this.#data);
    const cycle =
      (fight.killTimeMs + fight.spawnMs) / Math.max(fight.killTimeMs, player.attackIntervalMs);
    const [first] = uses
      .filter(({ perAttack }) => perAttack > 0)
      .map(({ item, perAttack }) => {
        const attacks = (this.#owned.quantity.get(item) ?? 0) / perAttack;
        return { item, lastsForMs: attacks * attackMs * cycle };
      })
      .sort((a, b) => a.lastsForMs - b.lastsForMs);
    return first ?? null;
  }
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
  readonly #sets: ReadonlySet<GameId>[];
  readonly #keys = new Map<string, number>();
  readonly #setSigns: (readonly (1 | -1)[])[];

  constructor(
    state: GameState,
    data: GameData,
    { equipment, stance, spell }: Base,
    foe: Fighter & { threats: ReadonlySet<GameId> },
    area: CombatArea | null,
    items: Item[],
  ) {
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

  /** Přibližný výběr, když je sestav moc: součet vlastností vztažených k jejich rozsahu. */
  strongest(entries: Assembly[], limit: number): Assembly[] {
    const width = entries[0]?.values.length ?? 0;
    const ranges = Array.from({ length: width }, (_, index) => {
      const column = entries.map(({ values }) => values[index] ?? 0);
      const low = column.reduce((a, b) => Math.min(a, b));
      return { low, size: column.reduce((a, b) => Math.max(a, b)) - low };
    });
    const score = ({ values }: Assembly) =>
      ranges.reduce((sum, { low, size }, index) => {
        return size > 0 ? sum + ((values[index] ?? 0) - low) / size : sum;
      }, 0);
    return entries
      .map((entry) => ({ entry, score: score(entry) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ entry }) => entry);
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
    yield* this.#modifiers(equipment.bonuses);
    for (const { effect, trigger, to, chance, turns, when } of equipment.bonuses.effects) {
      const scope = { ...this.#own };
      if (!when.every(({ dimension, id }) => scope[dimension] === id)) continue;
      yield [`efekt ${effect} ${trigger} ${to} ${turns ?? ""}`, chance];
    }
  }

  *#modifiers({ modifiers }: Bonuses): Generator<[string, number]> {
    for (const modifier of modifiers) {
      const { stat, target, scope } = modifier;
      const rule = DIRECTIONS[stat.name];
      const scaled = scaleModifier(modifier, this.#state);
      if (!rule || target?.entity !== COMBAT || scaled.unsupportedCondition) continue;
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

/** Kolik má hráč čeho v bance, nasazeném vybavení i uložených sestavách. */
export function ownedQuantities(state: GameState): Map<GameId, number> {
  const quantity = new Map<GameId, number>();
  for (const { id, quantity: count } of state.bank) {
    quantity.set(id, (quantity.get(id) ?? 0) + count);
  }
  // Tentýž kus může být ve více sestavách, proto se z nich bere jen největší množství.
  const worn = new Map<GameId, number>();
  for (const list of [state.equipment, ...state.loadouts.map(({ equipment }) => equipment)]) {
    for (const { item, quantity: count, occupiedByOtherSlot } of list) {
      if (item && !occupiedByOtherSlot) worn.set(item, Math.max(worn.get(item) ?? 0, count, 1));
    }
  }
  for (const [id, count] of worn) quantity.set(id, (quantity.get(id) ?? 0) + count);
  return quantity;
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
      .filter(({ stat, scope, unsupportedCondition }) => {
        if (stat.name !== "FlatRuneCost" || unsupportedCondition) return false;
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
  const comparable = (spell: Spell) => spell.stats.length === 1 && isEmptyRating(spell);
  return castable.filter(
    (spell) =>
      !castable.some((better) => {
        const [mine] = spell.stats;
        const [theirs] = better.stats;
        return (
          comparable(spell) &&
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

/** S efekty nepřítele, které výpočet neumí, za bezpečný souboj neručí. */
function safetyOf(fight: FightEstimate): FightSafety {
  if (!fight.winnable || fight.survivalChance < SAFE_SURVIVAL) return "unsafe";
  return fight.enemyEffects ? "unknown" : "safe";
}
