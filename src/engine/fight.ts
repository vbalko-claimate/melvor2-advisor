import type { FightEstimate, FighterStats } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { Attack, CombatArea, EffectUse, GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { beltOf } from "./aids.js";
import type { BonusPool } from "./bonuses.js";
import { prepareEffect, type ReadyEffect } from "./effects.js";
import { type Matched, matchFighters, type ReadyFighter } from "./fighters.js";
import { type PossibleAttack, simulate } from "./simulate.js";

/** Víc soubojů už průměr skoro nezpřesní. */
const MAX_FIGHTS = 4000;
const HOUR = 3_600_000;

const NORMAL_ATTACK: Attack = {
  id: "MelvorBase:Normal" as GameId,
  name: "Normal Attack",
  unavoidable: false,
  hits: [{ damage: [{ type: "normal", percent: 1 }], delayMs: 0 }],
  preHit: [],
  onHit: [],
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

/** Hra dává XP za ubrané zdraví a za zabití navíc podle brnění a wardu. */
export const toughnessOf = ({ armour, ward }: Pick<FighterStats, "armour" | "ward">): number =>
  4 * armour + 50 * ward;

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
    { attacks: ownAttacks, triggers: matched.effects.player },
    { attacks: enemyAttacks, triggers: matched.effects.opponent },
    matched.recompute,
    fights,
    spawnMs,
  );

  const cycleMs = result.killTimeMs + spawnMs;
  const killsPerHour = result.winnable ? HOUR / cycleMs : 0;
  const toughness = toughnessOf(opponent);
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
      const refused = [...attack.preHit, ...attack.onHit].some((use) => !prepareEffect(use, data));
      if (attack.unsupportedEffects > 0 || unread || refused) {
        const reason = `útok ${attack.name} má efekty, které výpočet zatím neumí.`;
        notes.push({ source: who, reason });
      }
    }
  }
  const enemyEffects = matched.enemyEffects || notes.some(({ source }) => source === enemy.name);
  const { applied, notApplied } = bonuses.explain();
  return {
    enemy: enemyId,
    area: area?.id ?? null,
    spell: state.spell,
    prayers: state.prayers,
    toolbelt: beltOf(state),
    player: { ...visible(player), maxHitDealt: usualHit(player, ownAttacks, opponent) },
    opponent: visible(opponent),
    winnable: result.winnable,
    killTimeMs: result.killTimeMs,
    spawnMs,
    killsPerHour,
    experiencePerHour,
    damageTakenPerKill: result.damageTaken,
    damageTakenPerHour: result.damageTaken * killsPerHour,
    // Efekty můžou zásah zesílit nad to, co ukazují staty před soubojem.
    hardestHitTaken: Math.max(result.hardestHit, hardestHit(opponent, enemyAttacks, player)),
    survivalChance: result.survivalChance,
    enemyEffects,
    confidence: "estimate",
    applied: [...applied, ...matched.knownEffects],
    notApplied: [...notApplied, ...notes],
  };
}

/** Nepřítel bývá v jedné oblasti. Když je ve více, počítá se s tou nejsvětlejší. */
export function findArea({ combat }: GameData, enemy: GameId): CombatArea | undefined {
  return [...combat.areas.values()]
    .filter(({ enemies }) => enemies.includes(enemy))
    .sort((a, b) => a.darkness - b.darkness)[0];
}

function resolveAttacks({ attacks }: ReadyFighter, data: GameData): PossibleAttack[] {
  const prepare = (uses: EffectUse[]) => uses.flatMap((use) => prepareEffect(use, data) ?? []);
  let rest = 1;
  const special = attacks.flatMap(({ attack: id, chance: listed }) => {
    const attack = data.combat.attacks.get(id);
    const chance = Math.min(rest, listed);
    if (!attack || chance <= 0) return [];
    rest -= chance;
    return [{ attack, chance, preHit: prepare(attack.preHit), onHit: prepare(attack.onHit) }];
  });
  const normal = { attack: NORMAL_ATTACK, chance: rest, preHit: [], onHit: [] };
  return rest > 1e-9 ? [...special, normal] : special;
}

/** Max hit obvyklého útoku. Bumerang nebo kouzlo s vlastním útokem běžný útok nahrazují. */
function usualHit(attacker: ReadyFighter, attacks: PossibleAttack[], target: ReadyFighter): number {
  const usual = attacks.reduce((best, entry) => (entry.chance > best.chance ? entry : best));
  return hardestHit({ ...attacker, criticalChance: 0 }, [usual], target);
}

/** Rychlý odhad bez simulace. Slouží jen k výběru sestav, které se pak simulují. */
export function roughFight({ player, opponent, effects, spawnMs }: Matched, data: GameData) {
  const ownAttacks = resolveAttacks(player, data);
  const otherAttacks = resolveAttacks(opponent, data);
  const own = averageAttack(player, ownAttacks, opponent);
  const other = averageAttack(opponent, otherAttacks, player);
  if (own.damage <= 0) return { cycleMs: Number.POSITIVE_INFINITY, damageTaken: 0 };
  // Ward zeslabí každý zásah v průměru na polovinu a s každým o jedna klesne.
  const warded = Math.min(opponent.maxHitpoints, (opponent.ward * own.perHit) / 2);
  const hits = opponent.ward + Math.max(1, (opponent.maxHitpoints - warded) / own.perHit + 0.5);
  const direct = own.damage / own.cycleMs;
  const extra = damageOverTime(player, own, ownAttacks, effects.player, opponent, "target");
  const killTimeMs = (hits * own.perHit) / (direct + extra);
  const taken =
    other.damage / other.cycleMs +
    damageOverTime(opponent, other, otherAttacks, effects.opponent, player, "target") +
    damageOverTime(player, own, ownAttacks, effects.player, player, "self");
  return { cycleMs: killTimeMs + spawnMs, damageTaken: killTimeMs * taken };
}

/** Kolik poškození za milisekundu průměrně přidají krvácení, otravy apod. */
function damageOverTime(
  from: ReadyFighter,
  average: ReturnType<typeof averageAttack>,
  attacks: PossibleAttack[],
  triggers: ReadyEffect[],
  bearer: ReadyFighter,
  to: ReadyEffect["to"],
): number {
  const uses = [
    ...triggers.flatMap((use) => {
      const always = use.trigger === "attack" || use.trigger === "firstAttack";
      const onHit = use.trigger?.endsWith("it") && !use.trigger.startsWith("attacked");
      return always || onHit ? [{ use, share: always ? 1 : average.hits }] : [];
    }),
    ...attacks.flatMap(({ onHit, attack, chance }) =>
      onHit.map((use) => ({ use, share: chance * (attack.unavoidable ? 1 : from.hitChance) })),
    ),
  ];
  return uses.reduce((sum, { use, share }) => {
    const { effect } = use;
    if (use.to !== to || !effect.ticks || !effect.amount) return sum;
    const { avoidance = 0, damageTaken = 0 } = bearer.effects.get(effect.id) ?? {};
    const perCycle = share * use.chance * Math.max(0, 1 - avoidance);
    const lasting = (perCycle * effect.ticks.count * effect.ticks.intervalMs) / average.cycleMs;
    // Jeden stupeň se neobnovuje, dokud platí. U více stupňů se čeká, než se nasbírají.
    const stacks = effect.maxStacks > 1 ? Math.min(effect.maxStacks, lasting) : 1;
    const active = effect.maxStacks > 1 ? 1 : lasting / (1 + lasting);
    const base = { normal: (from.minHit + from.maxHit) / 2, maxHit: from.maxHit, fixed: 1 };
    const { type, value } = effect.amount;
    const amount = type === "damageDealt" ? average.perHit : type === "hitpoints" ? 0 : base[type];
    const raw = amount * value * (1 + damageTaken) * stacks * (1 - bearer.resistance);
    return sum + (Math.max(1, raw - bearer.armour) * active) / effect.ticks.intervalMs;
  }, 0);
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
      const taken = Math.max(0, 1 + to.damageTaken) * (1 - to.resistance);
      damage += hit * Math.max(1, raw * critical * taken - to.armour);
    });
  }
  const perHit = hitsPerAttack > 0 ? damage / hitsPerAttack : 0;
  return { damage, cycleMs, perHit, hits: hitsPerAttack };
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
  const { flatHitChance, immune, stanceRules, ...more } = rest;
  const { lifesteal, reflected, damageTaken, effects, ...shown } = more;
  return shown;
}
