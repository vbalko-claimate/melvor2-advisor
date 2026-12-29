import type { GameId } from "../contracts/common.js";
import type { Attack, EffectAmount } from "../contracts/game-data.js";
import type { ReadyEffect } from "./effects.js";
import type { Change, ReadyFighter } from "./fighters.js";
import { clamp } from "./numbers.js";

/** Strop práce na jeden odhad, u dlouhých soubojů jich proběhne míň. */
const MAX_STEPS = 200_000;
/** Souboj, který ani po tolika útocích neskončí, nemá smysl vést. */
const HOPELESS_STEPS = 20_000;

export interface PossibleAttack {
  attack: Attack;
  chance: number;
  preHit: ReadyEffect[];
  onHit: ReadyEffect[];
}

/** Jedna strana souboje. */
export interface Side {
  attacks: PossibleAttack[];
  /** Efekty z vybavení, vlastností a oblasti. */
  triggers: ReadyEffect[];
}

/** Staty obou stran, když na nich zrovna leží dané efekty. */
export type Recompute = (
  player: Change[],
  opponent: Change[],
) => { player: ReadyFighter; opponent: ReadyFighter };

export interface SimulationResult {
  winnable: boolean;
  killTimeMs: number;
  /** Přijaté poškození po odečtení toho, co postavě vrátily efekty a vysávání. */
  damageTaken: number;
  survivalChance: number;
  hardestHit: number;
}

/** Efekt, který na někom právě leží. */
interface Active {
  use: ReadyEffect;
  source: Combatant;
  stacks: number;
  turnsLeft: number | null;
  /** Tah, ve kterém efekt přišel, se do jeho trvání nepočítá. */
  fresh: boolean;
  ticksLeft: number;
  nextTickMs: number;
  /** Poškození jednoho intervalu ze všech stupňů dohromady. */
  perTick: number;
}

/**
 * Odehraje mnoho soubojů. Jak efekty běží, hra nepopisuje. Pravidla tady vycházejí z historie
 * a zbytek je předpoklad, obojí popisuje docs/07-combat-control.md.
 */
export function simulate(
  player: Side,
  opponent: Side,
  recompute: Recompute,
  maxFights: number,
  spawnMs = 0,
): SimulationResult {
  const stats = new StatsByEffects(recompute);
  // Každá strana losuje zvlášť, takže lepší obrana náhodně nezmění dobu zabití.
  // Postavu drží naživu jídlo, jinak by nešla změřit délka souboje.
  const you = new Combatant(player, seededRandom(1), true);
  const foe = new Combatant(opponent, seededRandom(2), false);
  you.foe = foe;
  foe.foe = you;
  const refresh = () => {
    if (!you.changed && !foe.changed) return;
    const next = stats.get(you, foe);
    you.stats = next.player;
    foe.stats = next.opponent;
    you.changed = false;
    foe.changed = false;
  };
  you.refresh = refresh;
  foe.refresh = refresh;
  let steps = 0;
  let fights = 0;
  let time = 0;
  let taken = 0;
  let survived = 0;
  while (fights < maxFights && steps < MAX_STEPS) {
    you.reset();
    foe.reset();
    refresh();
    you.restore();
    foe.restore();
    you.start();
    foe.start();
    let now = 0;
    const limit = steps + HOPELESS_STEPS;
    while (foe.health > 0) {
      if (steps++ >= limit) {
        return { winnable: false, killTimeMs: 0, damageTaken: 0, survivalChance: 0, hardestHit: 0 };
      }
      now = Math.min(you.nextMs, foe.nextMs, you.nextTickMs, foe.nextTickMs);
      if (foe.nextTickMs === now) foe.tick(now);
      else if (you.nextMs === now) you.act(now);
      else if (you.nextTickMs === now) you.tick(now);
      else foe.act(now);
    }
    foe.die();
    if (!you.fell) survived++;
    you.rest(now, spawnMs);
    fights++;
    time += now;
    taken += you.lost;
  }
  return {
    winnable: true,
    killTimeMs: time / fights,
    damageTaken: taken / fights,
    survivalChance: clamp(survived / fights),
    hardestHit: you.hardestHit,
  };
}

/** Stejná kombinace efektů se vrací pořád dokola, staty se proto počítají jen jednou. */
class StatsByEffects {
  readonly #recompute: Recompute;
  readonly #known = new Map<string, ReturnType<Recompute>>();

  constructor(recompute: Recompute) {
    this.#recompute = recompute;
  }

  get(you: Combatant, foe: Combatant): ReturnType<Recompute> {
    const key = `${you.effectsKey()}|${foe.effectsKey()}`;
    let stats = this.#known.get(key);
    if (!stats) {
      stats = this.#recompute(you.changes(), foe.changes());
      this.#known.set(key, stats);
    }
    return stats;
  }
}

class Combatant {
  readonly #side: Side;
  readonly #random: () => number;
  readonly #immortal: boolean;
  readonly #effects = new Map<string, Active>();
  /** Efekty, které přejdou do dalšího souboje. */
  readonly #lingering = new Set<string>();
  #attack: PossibleAttack | undefined;
  #hit = 0;
  #landed = false;
  #stunned = false;
  #ward = 0;
  #armourBroken = false;
  #lastDealt = 0;
  stats!: ReadyFighter;
  foe!: Combatant;
  refresh!: () => void;
  /** Efekty měnící staty se od posledního přepočtu změnily. */
  changed = true;
  health = 0;
  /** Zdraví, které bylo potřeba doplnit jídlem, protože by postava jinak umřela. */
  #fed = 0;
  hardestHit = 0;
  /** Čas dalšího zásahu a dalšího poškození z efektů od začátku souboje. */
  nextMs = 0;
  nextTickMs = Number.POSITIVE_INFINITY;

  constructor(side: Side, random: () => number, immortal: boolean) {
    this.#side = side;
    this.#random = random;
    this.#immortal = immortal;
  }

  get lost(): number {
    return this.#fed + this.stats.maxHitpoints - this.health;
  }

  get fell(): boolean {
    return this.#fed > 0;
  }

  reset(): void {
    if (this.#effects.size > 0) this.changed = true;
    for (const key of [...this.#effects.keys()]) {
      if (!this.#lingering.has(key)) this.#effects.delete(key);
    }
    this.#lingering.clear();
    this.#stunned = false;
    this.#armourBroken = false;
    this.#lastDealt = 0;
    this.#planTick();
  }

  /** Jed a podobné efekty na postavě běží i po smrti nepřítele, čas se počítá od dalšího souboje. */
  rest(now: number, spawnMs: number): void {
    const end = now + spawnMs;
    while (this.nextTickMs <= end) this.tick(this.nextTickMs);
    for (const [key, active] of this.#effects) {
      if (active.ticksLeft <= 0) continue;
      active.nextTickMs -= end;
      this.#lingering.add(key);
    }
  }

  restore(): void {
    this.health = this.stats.maxHitpoints;
    this.#fed = 0;
    this.#ward = this.stats.ward;
    this.nextMs = 0;
  }

  start(): void {
    this.#trigger("start", 0);
    this.#prepare(0);
  }

  effectsKey(): string {
    let key = "";
    for (const [id, { use, stacks }] of this.#effects) {
      if (use.effect.modifiers.length > 0) key += `${id}×${stacks};`;
    }
    return key;
  }

  changes(): Change[] {
    return [...this.#effects.values()].flatMap(({ use, stacks }) =>
      use.effect.modifiers.map((modifier) => ({ modifier, count: stacks })),
    );
  }

  /** Jeden zásah útoku, nebo promarněný tah omráčeného. */
  act(now: number): void {
    const current = this.#attack;
    if (this.#stunned || !current) {
      this.#endTurn(now);
      return;
    }
    const { attack, preHit, onHit } = current;
    const first = this.#hit === 0;
    if (first) this.#use(preHit, now);
    const damage = attack.hits[this.#hit]?.damage ?? [];
    this.#hit++;
    const chance = this.foe.stats.immune ? 0 : attack.unavoidable ? 1 : this.stats.hitChance;
    const landed = this.#random() < chance;
    if (landed) this.#strike(damage);
    // Návrat bumerangu nezraňuje, a tak ani nic nespustí.
    const empty = damage.length > 0 && damage.every(({ percent }) => percent === 0);
    if (this.foe.health > 0 && !empty) {
      this.#trigger("attack", now);
      if (first) this.#trigger("firstAttack", now);
      if (landed) {
        const firstLanded = !this.#landed;
        this.#landed = true;
        this.#use(onHit, now);
        this.#trigger("hit", now);
        if (firstLanded) this.#trigger("firstHit", now);
        if (first) this.#trigger("firstAttackHit", now);
        this.foe.#trigger("attackedHit", now);
        if (firstLanded) this.foe.#trigger("attackedFirstHit", now);
      } else {
        this.foe.#trigger("attackedEvaded", now);
      }
    }
    // Omráčení uprostřed útoku už naplánovalo další tah samo.
    if (this.#stunned) return;
    const next = attack.hits[this.#hit];
    if (next) this.nextMs = now + next.delayMs;
    else this.#endTurn(now);
  }

  /** Poškození z efektů, kterým zrovna doběhl interval. */
  tick(now: number): void {
    for (const [key, active] of this.#effects) {
      if (active.nextTickMs > now) continue;
      const { effect } = active.use;
      const lost = this.#lose(this.#weakened(active.perTick, effect.id));
      const { lifesteal = 0 } = active.source.stats.effects.get(effect.id) ?? {};
      if (lifesteal > 0 && active.source.health > 0) active.source.#heal(whole(lost * lifesteal));
      active.nextTickMs += effect.ticks?.intervalMs ?? Number.POSITIVE_INFINITY;
      if (--active.ticksLeft <= 0) this.#remove(key, active);
      if (this.health <= 0) break;
    }
    this.#planTick();
    this.refresh();
  }

  /** Výbuch po smrti zasáhne hned, na konec tahu už nedojde. */
  die(): void {
    for (const use of this.#side.triggers) {
      const { effect, trigger, to } = use;
      if (trigger !== "death" || to === "self" || !effect.amount || effect.heals) continue;
      if (effect.type !== "endOfTurn" || !this.#succeeds(use, this.foe)) continue;
      this.foe.#lose(amountOf(effect.amount, this, this.foe, this.#random));
    }
  }

  #strike(damage: Attack["hits"][number]["damage"]): void {
    const { minHit, maxHit, criticalChance, criticalMultiplier } = this.stats;
    const random = this.#random;
    let raw = 0;
    for (const { type, percent } of damage) {
      if (type === "unsupported") continue;
      if (type === "targetHitpoints") {
        raw += whole(Math.max(1, this.foe.health) * percent);
        continue;
      }
      const high = whole(maxHit * percent);
      const low = type === "maxHit" ? high : whole(minHit * percent);
      raw += low + Math.floor(random() * (high - low + 1));
    }
    if (criticalChance > 0 && random() < criticalChance) {
      raw = Math.trunc(raw * criticalMultiplier);
    }
    const { negationChance, reflected } = this.foe.stats;
    if (negationChance > 0 && random() < negationChance) raw = 0;
    const dealt = this.foe.#take(raw, this.stats, random);
    this.#lastDealt = dealt;
    if (dealt <= 0) return;
    if (this.stats.lifesteal > 0) this.#heal(Math.max(1, whole(dealt * this.stats.lifesteal)));
    // Odražené poškození nikdy nezabije.
    if (reflected > 0) this.#lose(Math.min(whole(dealt * reflected), Math.max(0, this.health - 1)));
  }

  #take(raw: number, attacker: ReadyFighter, random: () => number): number {
    if (raw <= 0) return 0;
    const { resistance, ward, armour, damageTaken } = this.stats;
    let damage = raw * Math.max(0, 1 + damageTaken) * (1 - resistance);
    if (ward > 0) damage *= 1 - this.#ward / ward;
    if (!this.#armourBroken) damage -= armour;
    const dealt = Math.max(1, whole(damage));
    if (dealt >= armour) this.#armourBroken = true;
    if (this.#ward > 0) {
      const { doubleWardDamageChance: double } = attacker;
      this.#ward = Math.max(0, this.#ward - (double > 0 && random() < double ? 2 : 1));
    }
    this.hardestHit = Math.max(this.hardestHit, dealt);
    return this.#lose(dealt);
  }

  #lose(damage: number): number {
    const lost = this.#immortal ? damage : Math.min(this.health, damage);
    this.health -= lost;
    while (this.#immortal && this.health <= 0) {
      this.health += this.stats.maxHitpoints;
      this.#fed += this.stats.maxHitpoints;
    }
    return lost;
  }

  /** Poškození z efektu snižuje odolnost i brnění. Historie sedí, jen když se nezaokrouhluje. */
  #weakened(damage: number, effect: GameId): number {
    const { effects, resistance, armour } = this.stats;
    const { damageTaken = 0 } = effects.get(effect) ?? {};
    const left = damage * Math.max(0, 1 + damageTaken) * (1 - resistance);
    return Math.max(1, left - (this.#armourBroken ? 0 : armour));
  }

  #heal(amount: number): void {
    this.health = Math.min(this.stats.maxHitpoints, this.health + amount);
  }

  #trigger(trigger: ReadyEffect["trigger"], now: number): void {
    for (const use of this.#side.triggers) {
      if (use.trigger === trigger) this.#apply(use, now);
    }
  }

  #use(uses: ReadyEffect[], now: number): void {
    for (const use of uses) this.#apply(use, now);
  }

  #apply(use: ReadyEffect, now: number): void {
    const bearer = use.to === "self" ? this : this.foe;
    if (!this.#succeeds(use, bearer)) return;
    bearer.#receive(use, this, now, use.trigger !== "start");
    this.refresh();
  }

  #succeeds({ chance, effect }: ReadyEffect, bearer: Combatant): boolean {
    const { avoidance = 0 } = bearer.stats.effects.get(effect.id) ?? {};
    const real = chance * (1 - avoidance);
    return real >= 1 || (real > 0 && this.#random() < real);
  }

  /** Efekt, který už na nositeli leží naplno, se znovu nepoužije ani neprodlouží. */
  #receive(use: ReadyEffect, source: Combatant, now: number, fresh: boolean): void {
    const { key, effect, turns } = use;
    const known = this.#effects.get(key);
    if (known && known.stacks >= effect.maxStacks) return;
    const { min, max } = use.stacks;
    const rolled = min + (max > min ? Math.floor(source.#random() * (max - min + 1)) : 0);
    const stacks = Math.min(effect.maxStacks, (known?.stacks ?? 0) + rolled);
    const stun = effect.type === "stun";
    const active: Active = {
      use,
      source,
      stacks,
      turnsLeft: turns,
      fresh: fresh && !stun,
      ticksLeft: 0,
      nextTickMs: Number.POSITIVE_INFINITY,
      perTick: 0,
    };
    if (effect.ticks && effect.amount) {
      const { intervalMs, count } = effect.ticks;
      const added = stacks - (known?.stacks ?? 0);
      const one = rawAmount(effect.amount, source, this, source.#random);
      active.perTick = (known?.perTick ?? 0) + one * added;
      // Další stupeň trvání neprodlouží.
      active.ticksLeft = known?.ticksLeft ?? count;
      active.nextTickMs = known?.nextTickMs ?? now + intervalMs;
    }
    this.#effects.set(key, active);
    if (effect.modifiers.length > 0) this.changed = true;
    if (effect.ticks) this.#planTick();
    if (stun) {
      // Omráčení rozdělaný útok zahodí a nositel promarní celý tah.
      this.#stunned = true;
      this.nextMs = now + this.stats.attackIntervalMs;
    }
  }

  #endTurn(now: number): void {
    const following: ReadyEffect[] = [];
    for (const [key, active] of this.#effects) {
      const { effect, next } = active.use;
      if (effect.type === "endOfTurn" && effect.amount) {
        const amount = amountOf(effect.amount, active.source, this, this.#random);
        if (effect.heals) this.#heal(amount);
        else this.#lose(amount);
      }
      if (active.turnsLeft === null) continue;
      if (active.fresh) active.fresh = false;
      else if (--active.turnsLeft <= 0) {
        this.#remove(key, active);
        if (next) following.push(next);
      }
    }
    for (const next of following) this.#receive(next, this, now, false);
    this.refresh();
    this.#prepare(now);
  }

  #remove(key: string, { use }: Active): void {
    this.#effects.delete(key);
    if (use.effect.modifiers.length > 0) this.changed = true;
    if (use.effect.type === "stun") {
      this.#stunned = [...this.#effects.values()].some((other) => other.use.effect.type === "stun");
    }
  }

  #planTick(): void {
    this.nextTickMs = Number.POSITIVE_INFINITY;
    for (const { nextTickMs } of this.#effects.values()) {
      this.nextTickMs = Math.min(this.nextTickMs, nextTickMs);
    }
  }

  #prepare(now: number): void {
    this.nextMs = now + this.stats.attackIntervalMs;
    this.#hit = 0;
    this.#landed = false;
    let roll = this.#random();
    for (const entry of this.#side.attacks) {
      this.#attack = entry;
      roll -= entry.chance;
      if (roll < 0) return;
    }
  }

  /** Hodnota, ze které se počítá síla efektu. */
  base(type: EffectAmount["type"], random: () => number): number {
    const { minHit, maxHit } = this.stats;
    switch (type) {
      case "normal":
        return minHit + Math.floor(random() * (maxHit - minHit + 1));
      case "maxHit":
        return maxHit;
      case "hitpoints":
        return Math.max(1, this.health);
      case "damageDealt":
        return this.#lastDealt;
      case "fixed":
        return 1;
    }
  }
}

const amountOf = (...from: Parameters<typeof rawAmount>) => whole(rawAmount(...from));

function rawAmount(
  { of, type, value }: EffectAmount,
  source: Combatant,
  bearer: Combatant,
  random: () => number,
): number {
  return (of === "source" ? source : bearer).base(type, random) * value;
}

const whole = (value: number) => Math.trunc(value + 1e-9);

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
