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
import { isConditionMet, type Situation } from "./conditions.js";
import { addEffect, EFFECT_STATS, effectName, prepareEffect, type ReadyEffect } from "./effects.js";
import { clamp } from "./numbers.js";
import { statLabel } from "./stat-labels.js";

export const COMBAT = "MelvorBase:Combat" as GameId;
/** Pěsti: hra je používá, když není nasazená žádná zbraň. */
export const FISTS = "MelvorBase:DefaultWeapon" as GameId;
export const LIFESTEAL = "MelvorBase:Lifesteal" as GameId;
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
    | "Spell"
    | "Effect"
    | "Area"
    | "Category",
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
  /** Bonusy pro jiný styl, postoj, nepřítele apod., než o které jde. */
  readonly #elsewhere = new Set<Modifier>();

  /** Bonusy podle statu, aby každý součet nemusel projít všechny. */
  readonly #byStat = new Map<string, Modifier[]>();

  readonly #situation: Situation;

  constructor(active: ActiveBonus[], situation: Situation) {
    this.#active = active;
    this.#situation = situation;
    for (const { modifier } of active) this.#index(modifier);
  }

  add(source: string, { modifiers }: Bonuses): void {
    this.#active.push(...modifiers.map((modifier) => ({ source, modifier })));
    for (const modifier of modifiers) this.#index(modifier);
  }

  /** Tytéž bonusy a k nim dočasné z efektů. Do rozpisu se dočasné nezapisují. */
  with(modifiers: Modifier[]): CombatBonuses {
    const changed = new CombatBonuses([], this.#situation);
    for (const [stat, known] of this.#byStat) changed.#byStat.set(stat, [...known]);
    for (const modifier of modifiers) changed.#index(modifier);
    return changed;
  }

  #index(modifier: Modifier): void {
    const known = this.#byStat.get(modifier.stat.name);
    if (known) known.push(modifier);
    else this.#byStat.set(modifier.stat.name, [modifier]);
  }

  /** Součet statu bojovníka v daném stylu, postoji apod. */
  sum(
    component: Component | "Action" | "MagicSpells" | "Loot" | "Areas",
    stat: string,
    scope: Scope = {},
    type?: string,
  ): number {
    return this.#sum(
      this.#byStat.get(stat) ?? [],
      ({ target, stat: { type: own } }) =>
        // Bonus bez cíle platí všude, kde se jeho stat používá.
        (target ? target.entity === COMBAT && target.component === component : own !== null) &&
        (type === undefined || own === type),
      scope,
    );
  }

  /** Bonusy k XP jednoho skillu. Patří sem i globální. */
  experience(skill: GameId, stat: "PercentXPGained" | "FlatXPGained"): number {
    const all = this.#active.map(({ modifier }) => modifier);
    const matches = ({ target, stat: { type, name } }: Modifier) => {
      if (type === null) return GLOBAL_STATS[name] === stat;
      return (!target || target.entity === skill) && name === stat;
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
      const met = modifier.condition ? isConditionMet(modifier.condition, this.#situation) : true;
      if (!inScope || met === false) {
        if (!this.#applied.has(modifier)) this.#elsewhere.add(modifier);
        continue;
      }
      if (modifier.unsupportedCondition || met === null) {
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
  /** Podíl způsobeného poškození, který se útočníkovi vrátí jako zdraví. */
  lifesteal: number;
  /** Podíl utrženého poškození, který dostane zpátky útočník. */
  reflected: number;
  /** O kolik víc poškození z útoků bojovník utrpí, 0.1 znamená o 10 %. */
  damageTaken: number;
  /** Vztah k efektům, které v souboji můžou přijít. */
  effects: ReadonlyMap<GameId, EffectDefence>;
  /** Styl soupeře, proti kterému je bojovník odolný. */
  immune: boolean;
  stanceRules: AttackStance;
}

export interface EffectDefence {
  /** Šance, že efekt na bojovníka nepůsobí. Záporná ho dělá náchylnějším. */
  avoidance: number;
  /** O kolik víc poškození z něj utrpí. */
  damageTaken: number;
  /** Jaký podíl poškození se vrátí tomu, kdo efekt způsobil. */
  lifesteal: number;
}

/** Bonus efektu, který na bojovníkovi leží v daném počtu stupňů. */
export interface Change {
  modifier: Modifier;
  count: number;
}

export interface Matched {
  player: ReadyFighter;
  opponent: ReadyFighter;
  /** Efekty z vybavení, vlastností a oblasti podle toho, kdo je spouští. */
  effects: { player: ReadyEffect[]; opponent: ReadyEffect[] };
  /** Staty obou stran s bonusy efektů, které na nich zrovna leží. */
  recompute(player: Change[], opponent: Change[]): { player: ReadyFighter; opponent: ReadyFighter };
  bonuses: CombatBonuses;
  spawnMs: number;
  /** Vlastnosti nepřítele nebo oblasti, které výpočet neumí. */
  enemyEffects: boolean;
  /** Efekty, se kterými simulace počítá. */
  knownEffects: Explanation["applied"];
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
  const situation = situationOf(state, enemy, area, you.stance);
  const bonuses = new CombatBonuses([...worn.active, ...other.active], situation);
  const notes: Matched["notes"] = other.uncertain
    .filter(({ location }) => location === null)
    .map(({ source, reason }) => ({ source, reason }));
  const effects = [...worn.effects, ...other.effects];
  const unread = [...worn.unreadEffects, ...other.unreadEffects];
  const include = ({ name, bonuses: own }: { name: string; bonuses: Bonuses }) => {
    bonuses.add(name, own);
    effects.push(...own.effects.map((use) => ({ source: name, use })));
    if (own.unsupportedEffects > 0) unread.push(name);
  };
  include({ name: `${you.stance.name} (postoj)`, bonuses: you.stance.bonuses });
  const hostile = new Set<string>();
  const includeHostile = (name: string, own: Bonuses) => {
    hostile.add(name);
    include({ name, bonuses: own });
  };
  for (const id of [...enemy.passives, ...(area?.passives ?? [])]) {
    const passive = combat.passives.get(id);
    if (passive) includeHostile(`${passive.name} (vlastnost nepřítele)`, passive.bonuses);
  }
  if (area?.effect) {
    const disabled = bonuses.sum("Areas", "DisableAreaEffect", {
      Area: area.id,
      Category: area.category,
    });
    if (disabled <= 0) includeHostile(`${area.name} (oblast)`, area.effect);
  }
  const pairs = {
    style: [you.stance.style, foe.stance.style],
    element: [you.element, foe.element],
  };
  for (const matchup of combat.matchups) {
    const [own, other] = pairs[matchup.dimension];
    if (matchup.player === own && matchup.enemy === other) include(matchup);
  }
  let enemyEffects = false;
  const refuse = (source: string, reason: string) => {
    notes.push({ source, reason });
    if (hostile.has(source)) enemyEffects = true;
  };
  for (const source of new Set(unread)) refuse(source, "bojové efekty výpočet zatím neumí.");

  const ready: Matched["effects"] = { player: [], opponent: [] };
  const known: Explanation["applied"] = [];
  for (const { source, use } of effects) {
    const met = use.condition ? isConditionMet(use.condition, situation) : true;
    // Efekt pro jiný styl, postoj nebo nepřítele do rozpisu nepatří.
    if (met === false) continue;
    if (met === null) {
      refuse(source, `efekt ${effectName(use, data)} platí jen za podmínky, kterou appka nezná.`);
      continue;
    }
    const effect = prepareEffect(use, data, use.trigger);
    if (!effect) {
      refuse(source, `efekt ${effectName(use, data)} výpočet zatím neumí.`);
      continue;
    }
    addEffect(ready[use.owner === "Player" ? "player" : "opponent"], effect);
    known.push({
      source: `${source}: ${effect.effect.name}`,
      stat: "EffectChance",
      value: use.chance,
    });
  }

  const possible = [...ready.player, ...ready.opponent];
  for (const { attack } of [...you.attacks, ...foe.attacks]) {
    const { preHit = [], onHit = [] } = combat.attacks.get(attack) ?? {};
    possible.push(...[...preHit, ...onHit].flatMap((use) => prepareEffect(use, data) ?? []));
  }
  const effectIds = new Set(possible.flatMap(withFollowing));
  const compare = (from: CombatBonuses) => {
    const yours = new Stats(you, foe, from, data, area?.darkness ?? 0, effectIds);
    const theirs = new Stats(foe, you, from, data, 0, effectIds);
    return { player: yours.against(theirs), opponent: theirs.against(yours) };
  };
  const { player, opponent } = compare(bonuses);
  const recompute: Matched["recompute"] = (own, other) => {
    if (own.length === 0 && other.length === 0) return { player, opponent };
    return compare(bonuses.with([...changesOf("Player", own), ...changesOf("Enemy", other)]));
  };
  const spawnMs = Math.max(
    0,
    BASE_SPAWN_MS * (1 + bonuses.sum("Action", "PercentSpawnInterval")) +
      bonuses.sum("Action", "FlatSpawnInterval"),
  );
  return {
    player,
    opponent,
    effects: ready,
    recompute,
    bonuses,
    spawnMs,
    enemyEffects,
    knownEffects: known,
    notes,
  };
}

/** Okolnosti souboje postavy v dané sestavě. */
export const situationOf = (
  { spell, prayers, slayerTasks, equipment }: GameState,
  { id: enemy }: Enemy,
  area: CombatArea | null,
  stance: Situation["stance"],
): Situation => ({ stance, spell, enemy, area, prayers, slayerTasks, equipment });

const withFollowing = ({ effect, next }: ReadyEffect): GameId[] =>
  next ? [effect.id, ...withFollowing(next)] : [effect.id];

const changesOf = (component: Component, changes: Change[]): Modifier[] =>
  changes.map(({ modifier, count }) => ({
    ...modifier,
    value: modifier.value * count,
    target: { entity: COMBAT, component },
  }));

/** Staty jednoho bojovníka i s bonusy. */
class Stats {
  readonly #fighter: Fighter;
  readonly #foe: Fighter;
  readonly #bonuses: CombatBonuses;
  readonly #data: GameData;
  readonly #darkness: number;
  readonly #effects: ReadonlySet<GameId>;

  constructor(
    fighter: Fighter,
    foe: Fighter,
    bonuses: CombatBonuses,
    data: GameData,
    areaDarkness: number,
    effects: ReadonlySet<GameId>,
  ) {
    this.#effects = effects;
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
      lifesteal: this.#sum("DisableLifesteal") > 0 ? 0 : this.stat(LIFESTEAL),
      reflected: Math.max(0, this.#sum("PercentAttackReflect")),
      damageTaken:
        this.#sum("PercentDamageTaken", { ...this.#ownScope(), Effect: null }) +
        this.#sum("PercentDamageTakenFromAttacks", this.#foeScope()),
      effects: this.#effectDefences(),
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
    return resistance(Math.max(0, protection), attacker.power(damageType), {
      flat: this.#sum("FlatResistance", scope),
      percent: this.#sum("PercentResistance", scope),
      triangle: this.#sum("ResistanceCombatTriangle", scope),
    });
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

  #effectDefences(): ReadyFighter["effects"] {
    const damageTaken = this.#sum("PercentDamageTaken", { ...this.#ownScope(), Effect: null });
    const read = (id: GameId | null): EffectDefence => {
      const scope = { ...this.#ownScope(), Effect: id };
      return {
        avoidance: Math.min(1, this.#sum("AvoidanceChance", scope)),
        damageTaken: this.#sum("PercentDamageTaken", scope, EFFECT_STATS) + damageTaken,
        lifesteal: this.#sum("EffectLifesteal", scope),
      };
    };
    // Dotaz bez efektu jen označí bonusy k efektům, které v tomhle souboji nepřijdou.
    read(null);
    return new Map([...this.#effects].map((id) => [id, read(id)]));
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

  #sum(stat: string, scope: Scope = this.#ownScope(), type?: string): number {
    return this.#bonuses.sum(this.#fighter.component, stat, scope, type);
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
