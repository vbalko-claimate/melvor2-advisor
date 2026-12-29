import { clamp } from "./numbers.js";

/** Bez zásahu trojúhelníku stylů odolnost výš nejde. */
const MAX_RESISTANCE = 0.7;

/** `percent` a `flat` jsou bonusy k hotové síle, `darkness` je tma po odečtení světla. */
export interface RatingBonuses {
  percent?: number;
  flat?: number;
  darkness?: number;
}

/** Síla útoku nebo obrany z efektivní úrovně a součtu bonusů vybavení. */
export function combatRating(
  level: number,
  bonus: number,
  { percent = 0, flat = 0, darkness = 0 }: RatingBonuses = {},
): number {
  const base = Math.floor((level + 9) * (bonus + 64) + 1e-9);
  const rating = Math.floor(base * (1 + percent) + flat + 1e-9);
  return Math.max(1, Math.trunc(rating * (1 - 0.05 * Math.min(20, Math.max(0, darkness))) + 1e-9));
}

/** Šance na zásah, na kontrolní sadě sedí v mezích náhody, viz docs/07-combat-control.md. */
export function hitChance(attack: number, defence: number, flat = 0): number {
  const chance = attack >= defence ? 1 - defence / (2 * attack) : attack / (2 * defence);
  return clamp(chance + flat);
}

/** Základní max hit pro Melee a Ranged před trojúhelníkem stylů a odolností. */
export function baseMaxHit(level: number, strengthBonus: number): number {
  return Math.floor(10 * (2.2 + level / 10 + ((level + 17) * strengthBonus) / 640));
}

/** Základní max hit kouzla. `damageBonus` je zlomek, 0.04 znamená 4 %. */
export function spellMaxHit(level: number, spellHit: number, damageBonus: number): number {
  return Math.floor(spellHit * (1 + damageBonus) * (1 + (level + 1) / 200));
}

/** Bonusy jsou zlomky kromě `flat`. `triangle` je výhoda stylu, např. 0.1. */
export interface MaxHitBonuses {
  percent?: number;
  flat?: number;
  triangle?: number;
}

/** Max hit před odolností cíle. Výhoda živlu patří do `percent`. */
export function maxHit(
  base: number,
  { percent = 0, flat = 0, triangle = 0 }: MaxHitBonuses = {},
): number {
  return Math.max(1, Math.floor((base * (1 + percent) + flat) * (1 + triangle) + 1e-9));
}

/** Min hit před odolností cíle. `ofMaxHit` je podíl max hitu, který se k němu přičte. */
export function minHit(highest: number, flat = 0, ofMaxHit = 0): number {
  return Math.min(highest, Math.max(1, Math.floor(1 + flat + highest * ofMaxHit + 1e-9)));
}

/** Poškození po odolnosti cíle, nejméně 1. */
export function damageAfterResistance(damage: number, resisted: number): number {
  return Math.max(1, Math.floor(damage * (1 - resisted)));
}

/** Bonusy k odolnosti jsou zlomky. `triangle` je úprava podle stylů, např. -0.15. */
export interface ResistanceBonuses {
  flat?: number;
  percent?: number;
  triangle?: number;
}

/** Podíl poškození, který ubere odolnost. Trojúhelník stylů se počítá až po stropu. */
export function resistance(
  protection: number,
  enemyPower: number,
  { flat = 0, percent = 0, triangle = 0 }: ResistanceBonuses = {},
): number {
  const total = protection + enemyPower;
  const base = total > 0 ? protection / total : 0;
  const inner = Math.min(MAX_RESISTANCE, Math.max(0, (base + flat) * (1 + percent)));
  return clamp(inner * (1 + triangle));
}
