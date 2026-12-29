import { describe, expect, it } from "vitest";
import {
  baseMaxHit,
  combatRating,
  damageAfterResistance,
  hitChance,
  maxHit,
  resistance,
  spellMaxHit,
} from "../src/engine/combat.js";

/** Meze síly útoku a obrany na začátku a na konci úseku. */
interface Sample {
  who: string;
  attack: [number, number];
  defence: [number, number];
  hits: number;
  attempts: number;
}

/** Kontrolní sada z historie savů, popsaná v docs/07-combat-control.md. */
const SAMPLES: Sample[] = [
  {
    who: "postava → Red Slime",
    attack: [6532, 6644],
    defence: [1840, 2093],
    hits: 237,
    attempts: 292,
  },
  {
    who: "postava → Blue Slime",
    attack: [6532, 6644],
    defence: [4325, 4325],
    hits: 302,
    attempts: 437,
  },
  {
    who: "postava → Rainbow Slime",
    attack: [6532, 6644],
    defence: [9361, 9361],
    hits: 699,
    attempts: 1868,
  },
  {
    who: "Red Slime → postava",
    attack: [4061, 4061],
    defence: [7440, 9672],
    hits: 81,
    attempts: 302,
  },
  {
    who: "Blue Slime → postava",
    attack: [4012, 4012],
    defence: [1473, 1599],
    hits: 377,
    attempts: 473,
  },
  {
    who: "Rainbow Slime → postava",
    attack: [8100, 8100],
    defence: [1473, 1599],
    hits: 2013,
    attempts: 2224,
  },
  {
    who: "Mangrove Strider → postava",
    attack: [4830, 4830],
    defence: [7120, 9256],
    hits: 963,
    attempts: 3066,
  },
  {
    who: "Rainbow Slime → postava (16. 12.)",
    attack: [8100, 8100],
    defence: [5331, 5331],
    hits: 255,
    attempts: 401,
  },
];

describe("boj", () => {
  it("síla roste s úrovní i s bonusem", () => {
    expect(combatRating(1, 0)).toBe(640);
    expect(combatRating(29, 36)).toBe(3800);
  });

  it("stejně silné strany mají zhruba poloviční šanci a nic nevyjde mimo 0 až 1", () => {
    expect(hitChance(5000, 5000)).toBeCloseTo(0.5, 3);
    expect(hitChance(1e9, 1)).toBeLessThanOrEqual(1);
    expect(hitChance(-100, 500)).toBe(0);
  });

  it("odolnost má strop, který zvedne jen výhoda stylu, a zásah dá aspoň 1", () => {
    expect(resistance(9000, 1000)).toBe(0.7);
    expect(resistance(9000, 1000, { triangle: 0.15 })).toBeCloseTo(0.805);
    expect(resistance(0, 0)).toBe(0);
    // Pevný i procentní bonus se počítají ještě pod stropem, trojúhelník až nad ním.
    expect(resistance(500, 500, { flat: 0.1, percent: 0.1 })).toBeCloseTo(0.66);
    expect(resistance(500, 500, { flat: 0.1, percent: 0.5, triangle: 0.1 })).toBeCloseTo(0.77);
    expect(resistance(100, 900, { flat: -0.5 })).toBe(0);
    expect(damageAfterResistance(1, 0.7)).toBe(1);
    expect(maxHit(100, { percent: 0.1, flat: 5, triangle: -0.1 })).toBe(103);
  });

  it.each(SAMPLES)("šance na zásah odpovídá historii: $who", (sample) => {
    const measured = sample.hits / sample.attempts;
    const noise = 3 * Math.sqrt((measured * (1 - measured)) / sample.attempts);
    const low = hitChance(sample.attack[0], sample.defence[1]);
    const high = hitChance(sample.attack[1], sample.defence[0]);
    expect(measured).toBeGreaterThan(low - noise);
    expect(measured).toBeLessThan(high + noise);
  });

  it("odpovídá obrazovce hry: Ranged 46 proti Hobgolbinovi a Mangrove Caterpillarovi", () => {
    const accuracy = combatRating(46, -4);
    expect(accuracy).toBe(3300);
    expect(hitChance(accuracy, 1659)).toBeCloseTo(0.75, 2);
    expect(hitChance(accuracy, 12_152)).toBeCloseTo(0.14, 2);
    expect(hitChance(1953, combatRating(46, 81))).toBeCloseTo(0.12, 2);
    expect(hitChance(8004, combatRating(46, 94))).toBeCloseTo(0.46, 2);
    // Proti magii se obranná úroveň skládá z Defence a Magic.
    expect(Math.floor(combatRating(0.3 * 46 + 0.7 * 47, 79))).toBe(7965);
    // Odolnost postavy snižuje nevýhoda Ranged proti Melee.
    const own = [
      resistance(436, 367, { triangle: -0.15 }),
      resistance(436, 1173, { triangle: -0.15 }),
    ] as const;
    expect(own[0]).toBeCloseTo(0.46, 2);
    expect(own[1]).toBeCloseTo(0.23, 2);
    expect(Math.floor(baseMaxHit(16, -23) * (1 - own[0]))).toBe(14);
    expect(Math.floor(baseMaxHit(46, 85) * (1 - own[1]))).toBe(116);
    // Bumerang dává 200 % poškození a trojúhelník ubírá 10 % max hitu.
    const boomerang = 2 * Math.floor(baseMaxHit(46, 7) * 0.9);
    expect(Math.floor(boomerang * (1 - resistance(23, 588)))).toBe(127);
    expect(Math.floor(boomerang * (1 - resistance(110, 588)))).toBe(111);
  });

  it("odpovídá obrazovce hry: Melee proti Mangrove Caterpillarovi", () => {
    const accuracy = combatRating(47, 99);
    expect(accuracy).toBe(9128);
    expect(hitChance(accuracy, 8820)).toBeCloseTo(0.52, 2);
    expect(hitChance(8004, combatRating(46, 155))).toBeCloseTo(0.33, 2);
    // Bone Casing přidává 15 k síle a 5 k min hitu.
    const enemy = resistance(110, 1148 + 15);
    expect(enemy).toBeCloseTo(0.09, 2);
    expect(baseMaxHit(44, 38)).toBe(102);
    expect(Math.floor(102 * (1 - enemy))).toBe(93);
    expect(Math.floor(6 * (1 - enemy))).toBe(5);
    expect(Math.floor(baseMaxHit(46, 85) * (1 - resistance(617, 1173)))).toBe(98);
  });

  it("odpovídá obrazovce hry: Magic proti Hobgolbinovi a Mangrove Caterpillarovi", () => {
    const accuracy = combatRating(47, 64);
    expect(accuracy).toBe(7168);
    expect(hitChance(accuracy, 1290)).toBeCloseTo(0.91, 2);
    expect(hitChance(accuracy, 4253)).toBeCloseTo(0.7, 2);
    // Obranný postoj přidává 3 k Defence.
    expect(hitChance(1953, combatRating(49, 59))).toBeCloseTo(0.14, 2);
    expect(hitChance(8004, combatRating(49, 72))).toBeCloseTo(0.51, 2);
    const own = [
      resistance(647, 367, { triangle: 0.15 }),
      resistance(647, 1173, { triangle: 0.15 }),
    ] as const;
    expect(Math.floor(baseMaxHit(16, -23) * (1 - own[0]))).toBe(6);
    expect(Math.floor(baseMaxHit(46, 85) * (1 - own[1]))).toBe(89);
    // Fire Wave: výhoda Magic proti Melee 10 %, u Caterpillara i ohně proti vzduchu 15 %.
    const spell = spellMaxHit(47, 75, 0.04);
    const neutral = maxHit(spell, { triangle: 0.1 });
    const strongElement = maxHit(spell, { percent: 0.15, triangle: 0.1 });
    expect(damageAfterResistance(neutral, resistance(23, 1148))).toBe(102);
    expect(damageAfterResistance(strongElement, resistance(110, 1148))).toBe(110);
  });
});
