import type { FightEstimate, FighterStats } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { Attack, CombatArea, GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import type { BonusPool } from "./bonuses.js";
import { type Matched, matchFighters, type ReadyFighter } from "./fighters.js";
import { clamp } from "./numbers.js";

/** Víc soubojů už průměr skoro nezpřesní. */
const MAX_FIGHTS = 4000;
/** Strop práce na jeden odhad, u dlouhých soubojů jich proběhne míň. */
const MAX_ATTACKS = 200_000;
/** Souboj, který ani po tolika útocích neskončí, nemá smysl vést. */
const HOPELESS_ATTACKS = 20_000;
const HOUR = 3_600_000;

const NORMAL_ATTACK: Attack = {
  id: "MelvorBase:Normal" as GameId,
  name: "Normal Attack",
  unavoidable: false,
  hits: [{ damage: [{ type: "normal", percent: 1 }], delayMs: 0 }],
  unsupportedEffects: 0,
};

/** Zkratky pro hledání sestavy, které stejný souboj počítá mnohokrát. */
export interface FightOptions {
  area?: GameId | null;
  /** Bonusy mimo vybavení, viz `collectOtherBonuses`. */
  other?: BonusPool;
  /** Míň soubojů je rychlejších, ale méně přesných. */
  fights?: number;
}

/**
 * Odhadne opakované souboje s nepřítelem v současném vybavení. Null, pokud k tomu chybí data.
 * Stejný vstup dá vždy stejný výsledek, i když uvnitř běží náhodná simulace.
 */
export function estimateFight(
  state: GameState,
  data: GameData,
  enemyId: GameId,
  { area: areaId = null, other, fights = MAX_FIGHTS }: FightOptions = {},
): FightEstimate | null {
  const enemy = data.enemies.get(enemyId);
  if (!enemy) return null;
  const area = areaId ? data.combat.areas.get(areaId) : findArea(data, enemyId);
  const matched = matchFighters(state, data, enemy, area ?? null, other);
  if (!matched) return null;
  const { player, opponent, bonuses, spawnMs, notes } = matched;
  const ownAttacks = resolveAttacks(player, data);
  const enemyAttacks = resolveAttacks(opponent, data);
  const result = simulate(
    new Striker(player, ownAttacks),
    new Striker(opponent, enemyAttacks),
    fights,
  );

  const cycleMs = result.killTimeMs + spawnMs;
  const killsPerHour = result.winnable ? HOUR / cycleMs : 0;
  // Hra dává XP za ubrané zdraví a za zabití navíc podle brnění a wardu.
  const toughness = 4 * opponent.armour + 50 * opponent.ward;
  const experiencePerHour = player.stanceRules.experience.map(({ skill, perDamage }) => {
    const flat = bonuses.experience(skill, "FlatXPGained");
    const factor = 1 + bonuses.experience(skill, "PercentXPGained");
    const perKill =
      (perDamage + flat) * opponent.maxHitpoints +
      (toughness > 0 ? perDamage * toughness + flat : 0);
    return { skill, value: perKill * factor * killsPerHour };
  });

  for (const [who, attacks] of [
    ["Tvoje výbava", ownAttacks],
    [enemy.name, enemyAttacks],
  ] as const) {
    for (const { attack } of attacks) {
      const unread = attack.hits.some(({ damage }) =>
        damage.some(({ type }) => type === "unsupported"),
      );
      if (attack.unsupportedEffects > 0 || unread) {
        const reason = `útok ${attack.name} má efekty, které výpočet zatím neumí.`;
        notes.push({ source: who, reason });
      }
    }
  }
  if (enemy.stats.some(({ id, quantity }) => id === "MelvorBase:Lifesteal" && quantity > 0)) {
    notes.push({ source: enemy.name, reason: "vysávání životů výpočet zatím neumí." });
  }
  const enemyEffects = matched.enemyEffects || notes.some(({ source }) => source === enemy.name);
  const { applied, notApplied } = bonuses.explain();
  return {
    enemy: enemyId,
    area: area?.id ?? null,
    spell: state.spell,
    player: { ...visible(player), maxHitDealt: usualHit(player, ownAttacks, opponent) },
    opponent: visible(opponent),
    winnable: result.winnable,
    killTimeMs: result.killTimeMs,
    spawnMs,
    killsPerHour,
    experiencePerHour,
    damageTakenPerKill: result.damageTaken,
    damageTakenPerHour: result.damageTaken * killsPerHour,
    hardestHitTaken: hardestHit(opponent, enemyAttacks, player),
    survivalChance: result.survivalChance,
    enemyEffects,
    confidence: "estimate",
    applied,
    notApplied: [...notApplied, ...notes],
  };
}

/** Nepřítel bývá v jedné oblasti. Když je ve více, počítá se s tou nejsvětlejší. */
export function findArea({ combat }: GameData, enemy: GameId): CombatArea | undefined {
  return [...combat.areas.values()]
    .filter(({ enemies }) => enemies.includes(enemy))
    .sort((a, b) => a.darkness - b.darkness)[0];
}

interface PossibleAttack {
  attack: Attack;
  chance: number;
}

function resolveAttacks({ attacks }: ReadyFighter, { combat }: GameData): PossibleAttack[] {
  let rest = 1;
  const special = attacks.flatMap(({ attack: id, chance: listed }) => {
    const attack = combat.attacks.get(id);
    const chance = Math.min(rest, listed);
    if (!attack || chance <= 0) return [];
    rest -= chance;
    return [{ attack, chance }];
  });
  return rest > 1e-9 ? [...special, { attack: NORMAL_ATTACK, chance: rest }] : special;
}

/** Útočník, který postupně vede útoky na jednoho soupeře. */
class Striker {
  readonly stats: ReadyFighter;
  readonly #attacks: PossibleAttack[];
  #attack: Attack = NORMAL_ATTACK;
  #hit = 0;
  /** Čas dalšího zásahu od začátku souboje. */
  nextMs = 0;

  constructor(stats: ReadyFighter, attacks: PossibleAttack[]) {
    this.stats = stats;
    this.#attacks = attacks;
  }

  reset(random: () => number): void {
    this.nextMs = 0;
    this.#prepare(random);
  }

  /** Vrátí hrubé poškození jednoho zásahu, 0 znamená vedle. */
  strike(target: ReadyFighter, random: () => number): number {
    const { hitChance, minHit, maxHit, criticalChance, criticalMultiplier } = this.stats;
    const chance = target.immune ? 0 : this.#attack.unavoidable ? 1 : hitChance;
    const damage = this.#attack.hits[this.#hit]?.damage ?? [];
    this.#hit++;
    const next = this.#attack.hits[this.#hit];
    if (next) this.nextMs += next.delayMs;
    else this.#prepare(random);
    if (random() >= chance) return 0;
    let raw = 0;
    for (const { type, percent } of damage) {
      if (type === "unsupported") continue;
      const high = Math.trunc(maxHit * percent + 1e-9);
      const low = type === "maxHit" ? high : Math.trunc(minHit * percent + 1e-9);
      raw += low + Math.floor(random() * (high - low + 1));
    }
    if (criticalChance > 0 && random() < criticalChance) {
      raw = Math.trunc(raw * criticalMultiplier);
    }
    return target.negationChance > 0 && random() < target.negationChance ? 0 : raw;
  }

  #prepare(random: () => number): void {
    this.nextMs += this.stats.attackIntervalMs;
    this.#hit = 0;
    let roll = random();
    for (const { attack, chance } of this.#attacks) {
      this.#attack = attack;
      roll -= chance;
      if (roll < 0) return;
    }
  }
}

/** Zdraví, ward a brnění během jednoho souboje. */
class Defender {
  readonly #stats: ReadyFighter;
  #ward: number;
  #broken = false;
  health: number;

  constructor(stats: ReadyFighter, health = stats.maxHitpoints) {
    this.#stats = stats;
    this.#ward = stats.ward;
    this.health = health;
  }

  take(raw: number, attacker: ReadyFighter, random: () => number): number {
    if (raw <= 0) return 0;
    const { resistance, ward, armour } = this.#stats;
    let damage = raw * (1 - resistance);
    if (ward > 0) damage *= 1 - this.#ward / ward;
    if (!this.#broken) damage -= armour;
    const dealt = Math.max(1, Math.trunc(damage + 1e-9));
    if (dealt >= armour) this.#broken = true;
    if (this.#ward > 0) {
      const { doubleWardDamageChance: double } = attacker;
      this.#ward = Math.max(0, this.#ward - (double > 0 && random() < double ? 2 : 1));
    }
    const lost = Math.min(this.health, dealt);
    this.health -= lost;
    return lost;
  }
}

interface SimulationResult {
  winnable: boolean;
  killTimeMs: number;
  damageTaken: number;
  survivalChance: number;
}

function simulate(player: Striker, enemy: Striker, maxFights: number): SimulationResult {
  // Každá strana losuje zvlášť, takže lepší obrana náhodně nezmění dobu zabití.
  const yours = seededRandom(1);
  const theirs = seededRandom(2);
  let attacks = 0;
  let fights = 0;
  let time = 0;
  let taken = 0;
  let survived = 0;
  while (fights < maxFights && attacks < MAX_ATTACKS) {
    const foe = new Defender(enemy.stats);
    // Postava v simulaci neumírá, jinak by nešla změřit délka souboje.
    const you = new Defender(player.stats, Number.POSITIVE_INFINITY);
    player.reset(yours);
    enemy.reset(theirs);
    let damage = 0;
    let now = 0;
    const limit = attacks + HOPELESS_ATTACKS;
    while (foe.health > 0) {
      if (attacks++ >= limit) {
        return { winnable: false, killTimeMs: 0, damageTaken: 0, survivalChance: 0 };
      }
      if (player.nextMs <= enemy.nextMs) {
        now = player.nextMs;
        foe.take(player.strike(enemy.stats, yours), player.stats, yours);
      } else {
        damage += you.take(enemy.strike(player.stats, theirs), enemy.stats, theirs);
      }
    }
    fights++;
    time += now;
    taken += damage;
    if (damage < player.stats.maxHitpoints) survived++;
  }
  return {
    winnable: true,
    killTimeMs: time / fights,
    damageTaken: taken / fights,
    survivalChance: clamp(survived / fights),
  };
}

/** Max hit obvyklého útoku. Bumerang nebo kouzlo s vlastním útokem běžný útok nahrazují. */
function usualHit(attacker: ReadyFighter, attacks: PossibleAttack[], target: ReadyFighter): number {
  const usual = attacks.reduce((best, entry) => (entry.chance > best.chance ? entry : best));
  return hardestHit({ ...attacker, criticalChance: 0 }, [usual], target);
}

/** Rychlý odhad bez simulace. Slouží jen k výběru sestav, které se pak simulují. */
export function roughFight({ player, opponent, spawnMs }: Matched, data: GameData) {
  const own = averageAttack(player, resolveAttacks(player, data), opponent);
  const other = averageAttack(opponent, resolveAttacks(opponent, data), player);
  if (own.damage <= 0) return { cycleMs: Number.POSITIVE_INFINITY, damageTaken: 0 };
  // Ward zeslabí každý zásah v průměru na polovinu a s každým o jedna klesne.
  const warded = Math.min(opponent.maxHitpoints, (opponent.ward * own.perHit) / 2);
  const hits = opponent.ward + Math.max(1, (opponent.maxHitpoints - warded) / own.perHit + 0.5);
  const killTimeMs = (hits * own.perHit * own.cycleMs) / own.damage;
  return {
    cycleMs: killTimeMs + spawnMs,
    damageTaken: (killTimeMs / other.cycleMs) * other.damage,
  };
}

function averageAttack(from: ReadyFighter, attacks: PossibleAttack[], to: ReadyFighter) {
  const critical = 1 + from.criticalChance * (from.criticalMultiplier - 1);
  const average = (from.minHit + from.maxHit) / 2;
  let damage = 0;
  let hitsPerAttack = 0;
  let cycleMs = from.attackIntervalMs;
  for (const { attack, chance } of attacks) {
    attack.hits.forEach(({ damage: parts, delayMs }, index) => {
      if (index > 0) cycleMs += chance * delayMs;
      const raw = parts.reduce((sum, { type, percent }) => {
        return sum + percent * (type === "maxHit" ? from.maxHit : average);
      }, 0);
      if (raw <= 0 || to.immune) return;
      const hit = chance * (attack.unavoidable ? 1 : from.hitChance) * (1 - to.negationChance);
      hitsPerAttack += hit;
      damage += hit * Math.max(1, raw * critical * (1 - to.resistance) - to.armour);
    });
  }
  return { damage, cycleMs, perHit: hitsPerAttack > 0 ? damage / hitsPerAttack : 0 };
}

function hardestHit(
  attacker: ReadyFighter,
  attacks: PossibleAttack[],
  target: ReadyFighter,
): number {
  if (target.immune) return 0;
  const critical = attacker.criticalChance > 0 ? attacker.criticalMultiplier : 1;
  const raw = attacks.flatMap(({ attack }) =>
    attack.hits.map(({ damage }) =>
      damage.reduce((sum, { percent }) => sum + Math.trunc(attacker.maxHit * percent + 1e-9), 0),
    ),
  );
  const highest = Math.trunc(Math.max(0, ...raw) * critical);
  return highest > 0 ? Math.max(1, Math.trunc(highest * (1 - target.resistance) + 1e-9)) : 0;
}

/** Jen to, co patří do kontraktu. */
function visible(stats: ReadyFighter): FighterStats {
  const { attacks, criticalMultiplier, negationChance, doubleWardDamageChance, ...rest } = stats;
  const { flatHitChance, immune, stanceRules, ...shown } = rest;
  return shown;
}

/** Mulberry32 s pevným semínkem. */
function seededRandom(seed: number): () => number {
  let state = Math.imul(0x9e3779b9, seed);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}
