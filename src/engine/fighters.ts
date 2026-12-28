import type { Explanation, FighterStats } from "../contracts/advice.js";
import type { GameId, Quantity } from "../contracts/common.js";
import type {
  AttackChance,
  AttackStance,
  Bonuses,
  CombatArea,
  CombatStyleRules,
  DamageRatings,
  Enemy,
  GameData,
  LevelRatio,
  Modifier,
} from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import {
  type ActiveBonus,
  type BonusPool,
  collectEquipmentBonuses,
  collectOtherBonuses,
  GLOBAL_STATS,
} from "./bonuses.js";
import {
  baseMaxHit,
  combatRating,
  damageAfterResistance,
  hitChance,
  maxHit,
  minHit,
  resistance,
  spellMaxHit,
} from "./combat.js";
import { clamp } from "./numbers.js";
import { statLabel } from "./stat-labels.js";

export const COMBAT = "MelvorBase:Combat" as GameId;
/** Pěsti: hra je používá, když není nasazená žádná zbraň. */
export const FISTS = "MelvorBase:DefaultWeapon" as GameId;
const MIN_ATTACK_INTERVAL = 250;
/** Prodleva před dalším nepřítelem. Změřená z historie, viz docs/07-combat-control.md. */
const BASE_SPAWN_MS = 3000;
const HITPOINTS_PER_LEVEL = 10;
const BASE_CRITICAL_MULTIPLIER = 1.5;

type Component = "Player" | "Enemy";
export type Scope = Partial<
  Record<
    | "CombatStyle"
    | "AttackStance"
    | "Element"
    | "CombatLevel"
    | "CombatStat"
    | "DamageType"
    | "AmmoType"
    | "Rune"
    | "Spell",
    GameId | null
  >
>;

/** Bonusy, které na délku souboje, XP ani přijaté poškození vliv nemají. */
const IRRELEVANT_TYPES = new Set(
  ["AmmoConsumption", "MagicSpell", "CombatLoot", "CombatFood", "Prayer"].map(
    (name) => `MelvorBase:${name}`,
  ),
);

/** Sčítá bojové staty obou stran a zapisuje, odkud se vzaly. */
export class CombatBonuses {
  readonly #active: ActiveBonus[];
  readonly #applied = new Set<Modifier>();
  readonly #refused = new Map<Modifier, string>();
  /** Bonusy pro jiný styl, postoj apod., než se právě používá. */
  readonly #elsewhere = new Set<Modifier>();

  /** Bonusy podle statu, aby každý součet nemusel projít všechny. */
  readonly #byStat = new Map<string, Modifier[]>();

  constructor(active: ActiveBonus[]) {
    this.#active = active;
    for (const { modifier } of active) this.#index(modifier);
  }

  add(source: string, { modifiers }: Bonuses): void {
    this.#active.push(...modifiers.map((modifier) => ({ source, modifier })));
    for (const modifier of modifiers) this.#index(modifier);
  }

  #index(modifier: Modifier): void {
    const known = this.#byStat.get(modifier.stat.name);
    if (known) known.push(modifier);
    else this.#byStat.set(modifier.stat.name, [modifier]);
  }

  /** Součet statu bojovníka v daném stylu, postoji apod. */
  sum(
    component: Component | "Action" | "MagicSpells" | "Loot",
    stat: string,
    scope: Scope = {},
  ): number {
    return this.#sum(
      this.#byStat.get(stat) ?? [],
      ({ target }) => target?.entity === COMBAT && target.component === component,
      scope,
    );
  }

  /** Bonusy k XP jednoho skillu. Patří sem i globální. */
  experience(skill: GameId, stat: "PercentXPGained" | "FlatXPGained"): number {
    const all = this.#active.map(({ modifier }) => modifier);
    const matches = ({ target, stat: { type, name } }: Modifier) => {
      if (type === null) return GLOBAL_STATS[name] === stat;
      return target?.entity === skill && name === stat;
    };
    return this.#sum(all, matches, {});
  }

  explain(): Pick<Explanation, "applied" | "notApplied"> {
    const applied: Explanation["applied"] = [];
    const notApplied: Explanation["notApplied"] = [];
    for (const { source, modifier } of this.#active) {
      const { stat, target, value } = modifier;
      if (this.#applied.has(modifier)) {
        applied.push({ source, stat: stat.name, value });
        continue;
      }
      const refusal = this.#refused.get(modifier);
      if (!refusal) {
        if (this.#elsewhere.has(modifier) || target?.entity !== COMBAT) continue;
        if (stat.type !== null && IRRELEVANT_TYPES.has(stat.type)) continue;
      }
      const reason = refusal ?? "výpočet s tím zatím neumí.";
      notApplied.push({ source, reason: `${statLabel(stat.name)}: ${reason}` });
    }
    return { applied, notApplied };
  }

  #sum(modifiers: Modifier[], matches: (modifier: Modifier) => boolean, scope: Scope): number {
    let total = 0;
    for (const modifier of modifiers) {
      if (!matches(modifier)) continue;
      const inScope = modifier.scope.every(
        ({ dimension, id }) => !(dimension in scope) || scope[dimension as keyof Scope] === id,
      );
      if (!inScope) {
        if (!this.#applied.has(modifier)) this.#elsewhere.add(modifier);
        continue;
      }
      if (modifier.unsupportedCondition) {
        this.#refused.set(modifier, "platí jen za podmínky, kterou appka nezná.");
        continue;
      }
      if (modifier.scope.some(({ dimension }) => !(dimension in scope))) {
        this.#refused.set(modifier, "platí jen pro něco, co appka nerozezná.");
        continue;
      }
      total += modifier.value;
      this.#elsewhere.delete(modifier);
      this.#applied.add(modifier);
    }
    return total;
  }
}

/** Co o bojovníkovi víme, než se započtou bonusy a soupeř. */
export interface Fighter {
  component: Component;
  levels: ReadonlyMap<GameId, number>;
  stats: Quantity[];
  ratings: DamageRatings;
  damageType: GameId | null;
  element: GameId | null;
  stance: AttackStance;
  style: CombatStyleRules;
  attacks: AttackChance[];
}

/** Hodnoty, které navíc potřebuje simulace. */
export interface ReadyFighter extends FighterStats {
  /** Útoky a jejich šance. Zbytek do 1 je běžný útok. */
  attacks: AttackChance[];
  criticalMultiplier: number;
  /** Šance, že bojovník útok úplně zruší. */
  negationChance: number;
  doubleWardDamageChance: number;
  flatHitChance: number;
  /** Styl soupeře, proti kterému je bojovník odolný. */
  immune: boolean;
  stanceRules: AttackStance;
}

export interface Matched {
  player: ReadyFighter;
  opponent: ReadyFighter;
  bonuses: CombatBonuses;
  spawnMs: number;
  /** Vlastnosti nepřítele nebo oblasti, které výpočet neumí. */
  enemyEffects: boolean;
  /** Zdroje a pravidla, které se do výpočtu nedostaly. */
  notes: Explanation["notApplied"];
}

/** Null, pokud data k souboji nestačí, např. u neznámé zbraně nebo Magic bez kouzla. */
export function matchFighters(
  state: GameState,
  data: GameData,
  enemy: Enemy,
  area: CombatArea | null,
  other: BonusPool = collectOtherBonuses(state, data, COMBAT),
): Matched | null {
  const { combat } = data;
  const you = readPlayer(state, data);
  const foe = readEnemy(data, enemy);
  if (!you || !foe) return null;

  const worn = collectEquipmentBonuses(state, data);
  const bonuses = new CombatBonuses([...worn.active, ...other.active]);
  const notes: Matched["notes"] = other.uncertain
    .filter(({ location }) => location === null)
    .map(({ source, reason }) => ({ source, reason }));
  const effects = [...worn.effects, ...other.effects];
  const include = ({ name, bonuses: own }: { name: string; bonuses: Bonuses }) => {
    bonuses.add(name, own);
    if (own.unsupportedEffects > 0) effects.push(name);
  };
  include({ name: `${you.stance.name} (postoj)`, bonuses: you.stance.bonuses });
  let enemyEffects = area?.hasEffect ?? false;
  for (const id of [...enemy.passives, ...(area?.passives ?? [])]) {
    const passive = combat.passives.get(id);
    if (passive && passive.bonuses.unsupportedEffects > 0) enemyEffects = true;
    if (passive) include({ ...passive, name: `${passive.name} (vlastnost nepřítele)` });
  }
  const pairs = {
    style: [you.stance.style, foe.stance.style],
    element: [you.element, foe.element],
  };
  for (const matchup of combat.matchups) {
    const [own, other] = pairs[matchup.dimension];
    if (matchup.player === own && matchup.enemy === other) include(matchup);
  }
  if (area?.hasEffect) effects.push(`${area.name} (oblast)`);
  for (const source of new Set(effects)) {
    notes.push({ source, reason: "bojové efekty výpočet zatím neumí." });
  }

  const yours = new Stats(you, foe, bonuses, data, area?.darkness ?? 0);
  const theirs = new Stats(foe, you, bonuses, data, 0);
  const player = yours.against(theirs);
  const opponent = theirs.against(yours);
  const spawnMs = Math.max(
    0,
    BASE_SPAWN_MS * (1 + bonuses.sum("Action", "PercentSpawnInterval")) +
      bonuses.sum("Action", "FlatSpawnInterval"),
  );
  return { player, opponent, bonuses, spawnMs, enemyEffects, notes };
}

/** Staty jednoho bojovníka i s bonusy. */
class Stats {
  readonly #fighter: Fighter;
  readonly #foe: Fighter;
  readonly #bonuses: CombatBonuses;
  readonly #data: GameData;
  readonly #darkness: number;

  constructor(
    fighter: Fighter,
    foe: Fighter,
    bonuses: CombatBonuses,
    data: GameData,
    areaDarkness: number,
  ) {
    this.#fighter = fighter;
    this.#foe = foe;
    this.#bonuses = bonuses;
    this.#data = data;
    this.#darkness = Math.trunc(
      areaDarkness * (1 + this.#sum("PercentDarkness")) +
        this.#sum("FlatDarkness") -
        this.#sum("FlatLight"),
    );
  }

  against(target: Stats): ReadyFighter {
    const { style, stance, element, attacks } = this.#fighter;
    const interval = Math.floor(
      this.stat(style.intervalStat) * (1 + this.#sum("PercentAttackInterval")) +
        this.#sum("FlatAttackInterval"),
    );
    const highest = this.#maxHit();
    const accuracy = this.#accuracy();
    const flatHitChance = this.#sum("FlatHitChance");
    return {
      style: stance.style,
      stance: stance.id,
      element,
      maxHitpoints: this.#maxHitpoints(),
      attackIntervalMs: Math.max(MIN_ATTACK_INTERVAL, interval),
      accuracy,
      evasion: this.evasion(),
      hitChance: target.immune() ? 0 : hitChance(accuracy, target.evasion(), flatHitChance),
      minHit: minHit(highest, this.#sum("FlatMinHit"), this.#sum("MinHitBasedOnMaxHit")),
      maxHit: highest,
      maxHitDealt: damageAfterResistance(highest, target.resistance(this)),
      resistance: this.resistance(target),
      criticalChance: clamp(this.#sum("FlatCriticalHitChance")),
      armour: this.stat(style.armourStat),
      ward: this.stat(style.wardStat),
      attacks,
      criticalMultiplier: Math.max(
        1,
        BASE_CRITICAL_MULTIPLIER + this.#sum("FlatCriticalHitMultiplier"),
      ),
      negationChance: clamp(this.#sum("AttackDamageNegationChance")),
      doubleWardDamageChance: clamp(this.#sum("DoubleWardDamageChance")),
      flatHitChance,
      immune: this.immune(),
      stanceRules: stance,
    };
  }

  stat(id: GameId): number {
    const { stats } = this.#fighter;
    const rules = this.#data.combat.stats.get(id);
    const scope = { ...this.#ownScope(), CombatStat: id };
    const base = totalOf(stats, id) + this.#sum("FlatCombatStatValue", scope);
    const value = base * (1 + this.#sum("PercentCombatStatValue", scope));
    const rounded = rules?.isPercent ? value : roundHalfToEven(value);
    return rules?.allowNegative ? rounded : Math.max(0, rounded);
  }

  /** Obrana proti stylu a postoji soupeře. */
  evasion(): number {
    const { style, stance } = this.#foe;
    const scope = this.#foeScope();
    return combatRating(this.#level(style.evasionLevels), this.stat(stance.evasionStat), {
      percent: this.#sum("PercentEvasionRating", scope),
      flat: this.#sum("FlatEvasionRating", scope),
      darkness: this.#darkness,
    });
  }

  /** Podíl poškození od soupeře, který bojovník neutrpí. */
  resistance(attacker: Stats): number {
    const { ratings } = this.#fighter;
    const { damageType } = this.#foe;
    if (!damageType) return 0;
    const scope = { ...this.#foeScope(), DamageType: damageType };
    const own = { ...this.#ownScope(), DamageType: damageType };
    const protection = Math.trunc(
      (totalOf(ratings.protection, damageType) + this.#sum("FlatProtectionRating", own)) *
        (1 + this.#sum("PercentProtectionRating", own)),
    );
    return resistance(
      Math.max(0, protection),
      attacker.power(damageType),
      this.#sum("ResistanceCombatTriangle", scope),
    );
  }

  immune(): boolean {
    return this.#sum("ImmunityFrom", this.#foeScope()) > 0;
  }

  power(damageType: GameId): number {
    const scope = { ...this.#ownScope(), DamageType: damageType };
    const base = totalOf(this.#fighter.ratings.power, damageType);
    const total = base + this.#sum("FlatPowerRating", scope);
    return Math.max(1, Math.trunc(total * (1 + this.#sum("PercentPowerRating", scope)) + 1e-9));
  }

  #accuracy(): number {
    const { style, stance } = this.#fighter;
    return combatRating(this.#level(style.accuracyLevels), this.stat(stance.accuracyStat), {
      percent: this.#sum("PercentAccuracyRating"),
      darkness: this.#darkness,
    });
  }

  #maxHit(): number {
    const { maxHit: formula } = this.#fighter.style;
    const level = this.#level(formula.levels);
    const base =
      formula.type === "strength"
        ? baseMaxHit(level, this.stat(formula.stat))
        : spellMaxHit(level, this.stat(formula.stat), this.stat(formula.bonusStat));
    return maxHit(base, {
      percent: this.#sum("PercentMaxHit"),
      flat: this.#sum("FlatMaxHit"),
      triangle: this.#sum("MaxHitCombatTriangle"),
    });
  }

  #maxHitpoints(): number {
    const level = this.#level([{ level: this.#fighter.style.hitpointsLevel, ratio: 1 }]);
    const total =
      level * HITPOINTS_PER_LEVEL * (1 + this.#sum("PercentMaxHitpoints")) +
      this.#sum("FlatMaxHitpoints");
    return Math.max(1, Math.floor(total));
  }

  #level(ratios: LevelRatio[]): number {
    return ratios.reduce((total, { level, ratio }) => {
      const scope = { ...this.#ownScope(), CombatLevel: level };
      const own = this.#fighter.levels.get(level) ?? 1;
      return total + (own + this.#sum("FlatCombatLevel", scope)) * ratio;
    }, 0);
  }

  #sum(stat: string, scope: Scope = this.#ownScope()): number {
    return this.#bonuses.sum(this.#fighter.component, stat, scope);
  }

  #ownScope(): Scope {
    return scopeOf(this.#fighter);
  }

  /** Obranné bonusy se řídí tím, čím útočí soupeř. */
  #foeScope(): Scope {
    return scopeOf(this.#foe);
  }
}

function scopeOf({ stance, element }: Fighter): Scope {
  return { CombatStyle: stance.style, AttackStance: stance.id, Element: element };
}

function readPlayer(state: GameState, data: GameData): Fighter | null {
  const { combat } = data;
  const worn = wornItems(state, data);
  const weapon = worn.find(({ equipment }) => equipment?.weaponType)?.equipment;
  if (!weapon?.weaponType) return null;
  const { weaponType } = weapon;
  const chosen = state.stances.find((entry) => entry.weaponType === weaponType)?.stance;
  const stance = combat.stances.get(
    chosen ?? combat.weaponStances.get(weaponType)?.[0] ?? weaponType,
  );
  const style = stance && combat.styles.get(stance.style);
  if (!stance || !style) return null;
  const spell = style.usesSpells && state.spell ? combat.spells.get(state.spell) : undefined;
  if (style.usesSpells && !spell) return null;
  const parts = worn.flatMap(({ equipment }) => equipment ?? []);
  const sources = spell ? [...parts, spell] : parts;
  return {
    component: "Player",
    // Bojové úrovně mají v datech stejná ID jako skilly.
    levels: new Map(state.skills.map(({ id, level }) => [id, level ?? 1])),
    stats: sources.flatMap(({ stats }) => stats),
    ratings: {
      power: sources.flatMap(({ ratings }) => ratings.power),
      protection: sources.flatMap(({ ratings }) => ratings.protection),
    },
    damageType: weapon.damageType,
    element: spell?.element ?? weapon.element,
    stance,
    style,
    attacks: [
      ...parts.flatMap(({ attacks }) => attacks),
      // Kouzlo s vlastním útokem nahrazuje běžný útok, na který zbývá zbytek šance.
      ...(spell?.attack ? [{ attack: spell.attack, chance: 1 }] : []),
    ],
  };
}

export function readEnemy({ combat }: GameData, enemy: Enemy): Fighter | null {
  // Víc postojů u jednoho nepřítele v datech zatím není, rozhoduje nejčastější.
  const [first] = [...enemy.stances].sort((a, b) => b.weight - a.weight);
  const stance = first && combat.stances.get(first.stance);
  const style = stance && combat.styles.get(stance.style);
  if (!stance || !style) return null;
  return {
    component: "Enemy",
    levels: new Map(enemy.levels.map(({ id, quantity }) => [id, quantity])),
    stats: enemy.stats,
    ratings: enemy.ratings,
    damageType: enemy.damageType,
    element: enemy.element,
    stance,
    style,
    attacks: enemy.attacks,
  };
}

function wornItems(state: GameState, { items }: GameData) {
  const worn = state.equipment.flatMap(({ item: id, occupiedByOtherSlot }) => {
    const item = id && !occupiedByOtherSlot ? items.get(id) : undefined;
    return item?.equipment ? [item] : [];
  });
  if (worn.some(({ equipment }) => equipment?.weaponType)) return worn;
  const fists = items.get(FISTS);
  return fists ? [...worn, fists] : worn;
}

function totalOf(values: Quantity[], id: GameId): number {
  return values.reduce((sum, entry) => (entry.id === id ? sum + entry.quantity : sum), 0);
}

/** Hra zaokrouhluje polovinu k sudému číslu. */
function roundHalfToEven(value: number): number {
  const lower = Math.floor(value);
  const rest = value - lower;
  if (Math.abs(rest - 0.5) < 1e-9) return lower % 2 === 0 ? lower : lower + 1;
  return Math.round(value);
}
