import { describe, expect, it } from "vitest";
import type { FightEstimate } from "../src/contracts/advice.js";
import type { GameData, Item } from "../src/contracts/game-data.js";
import type { EquippedItem, GameState } from "../src/contracts/game-state.js";
import { estimateFight } from "../src/engine/fight.js";
import { bestGear } from "../src/engine/gear.js";
import {
  ammo,
  bonus,
  bow,
  combat,
  gear,
  quantities,
  type Setup,
  setUp,
  sword,
  twoHanded,
  weapon,
  worn,
} from "./support/combat-data.js";
import { id } from "./support/game-data-source.js";

function search(setup: Setup) {
  const { own, known, foe } = setUp(setup);
  const report = bestGear(own, known, foe.id, setup.options);
  if (!report) throw new Error("hledání nic nevrátilo");
  return report;
}
const names = (equipment: EquippedItem[]) =>
  equipment.flatMap(({ item, occupiedByOtherSlot }) =>
    item && !occupiedByOtherSlot ? [item.replace("MelvorBase:", "")] : [],
  );
const byStyle = (report: ReturnType<typeof search>, style: string) => {
  const found = report.styles.find((entry) => entry.style === id(style));
  if (!found) throw new Error(`chybí styl ${style}`);
  return found;
};

/** Všechny kombinace bez jakéhokoli vyřazování. */
function tryEverything(setup: Setup): FightEstimate {
  const { own, known, foe } = setUp(setup);
  const results: FightEstimate[] = [];
  const go = (index: number, equipment: EquippedItem[]) => {
    const slot = combat.slots[index];
    if (!slot) {
      for (const stanceId of [id("Slash"), id("Stab")]) {
        const stances = [{ weaponType: id("Sword"), stance: stanceId }];
        const result = estimateFight({ ...own, equipment, stances }, known, foe.id);
        if (result) results.push(result);
      }
      return;
    }
    go(index + 1, equipment);
    const wielded = equipment.map(({ item }) => item && known.items.get(item)?.equipment);
    if (wielded.some((entry) => entry?.occupiesSlots.includes(slot.id))) return;
    for (const item of setup.items) {
      if (item.equipment?.type !== slot.type) continue;
      go(index + 1, [...equipment, worn(slot.id.slice(11), item.name)]);
    }
  };
  go(0, []);
  const survives = ({ survivalChance }: FightEstimate) => survivalChance >= 0.999;
  const [best] = results.sort(
    (a, b) =>
      Number(survives(b)) - Number(survives(a)) ||
      (survives(a) ? 0 : b.survivalChance - a.survivalChance) ||
      b.killsPerHour - a.killsPerHour ||
      a.damageTakenPerKill - b.damageTakenPerKill,
  );
  if (!best) throw new Error("žádná kombinace");
  return best;
}

/** Malý opakovatelný generátor, aby se neúspěch dal zopakovat. */
function randomItems(seed: number): Item[] {
  let state = seed;
  const next = (from: number, to: number) => {
    state = (state * 48271) % 2147483647;
    return from + (state % (to - from + 1));
  };
  const armour = ["Helmet", "Torso", "Offhand"].flatMap((type) =>
    [1, 2, 3].map((index) =>
      gear(`${type}${index}`, type, {
        stats: {
          SlashAttackBonus: next(-10, 30),
          SlashDefenceBonus: next(-10, 40),
          MeleeStrengthBonus: next(-5, 25),
        },
        modifiers: next(0, 2) === 0 ? [bonus("FlatMaxHitpoints", next(1, 10))] : [],
      }),
    ),
  );
  return [sword, twoHanded, ...armour];
}

describe("bestGear", () => {
  it.each([1, 2, 3, 4, 5, 6])("najde totéž co úplné prohledání (výběr %i)", (seed) => {
    const setup: Setup = {
      items: randomItems(seed),
      // Lichý výběr má slabého nepřítele, sudý nebezpečného.
      enemy: seed % 2 ? {} : { levels: quantities({ Hitpoints: 60, Attack: 60, Strength: 60 }) },
    };
    const found = byStyle(search(setup), "Melee");
    const expected = tryEverything(setup);
    expect(found.exhaustive).toBe(true);
    expect(found.fight.survivalChance).toBeCloseTo(expected.survivalChance, 2);
    expect(found.fight.killsPerHour).toBeGreaterThanOrEqual(expected.killsPerHour * 0.995);
  });

  it("obouruční zbraň nechá druhou ruku prázdnou", () => {
    const shield = gear("Shield", "Offhand", { stats: { SlashDefenceBonus: 5 } });
    const { equipment } = byStyle(search({ items: [twoHanded, shield] }), "Melee");
    expect(names(equipment)).toEqual(["Greatsword"]);
    expect(equipment.find(({ slot }) => slot === id("Offhand"))).toMatchObject({
      item: twoHanded.id,
      occupiedByOtherSlot: true,
    });
  });

  it("kus na úkoly vybere jen na nepřítele z úkolu", () => {
    const plain = gear("Plain", "Helmet", { modifiers: [bonus("PercentMaxHit", 0.1)] });
    const slayer = gear("Slayer", "Helmet", {
      modifiers: [
        { ...bonus("PercentMaxHit", 0.5), condition: { type: "slayerTask", style: null } },
      ],
    });
    const { own, known, foe } = setUp({ items: [sword, plain, slayer] });
    const task = { master: id("Kuren"), enemy: foe.id, killed: 0, total: 9, active: false };
    const best = (slayerTasks: GameState["slayerTasks"]) => {
      const report = bestGear({ ...own, slayerTasks }, known, foe.id);
      return names(report?.styles[0]?.equipment ?? []);
    };
    expect(best([])).toContain("Plain");
    expect(best([task])).toContain("Slayer");
  });

  it("vynechá kusy, na které chybí úroveň", () => {
    const best = weapon("Best", "Sword", {
      stats: { AttackInterval: 2400, MeleeStrengthBonus: 200 },
      info: { requirements: [{ type: "level", skill: id("Attack"), level: 31 }] },
    });
    expect(names(byStyle(search({ items: [sword, best] }), "Melee").equipment)).toEqual(["Sword"]);
  });

  it("k luku vybere správné střelivo a řekne, na jak dlouho vystačí", () => {
    const items = [bow, ammo("Arrow", "Arrows", 5), ammo("Bolt", "Bolts", 90)];
    const { equipment, supplies } = byStyle(search({ items }), "Ranged");
    expect(names(equipment)).toEqual(["Arrow", "Bow"]);
    expect(supplies?.item).toBe(id("Arrow"));
    // 5000 střel po 2,4 s a k tomu prodlevy mezi souboji.
    expect(supplies?.lastsForMs).toBeGreaterThan(5000 * 2400);
  });

  it("bez zásoby střeliva styl nenabídne a řekne proč", () => {
    const items = [bow, ammo("Arrow", "Arrows", 5)];
    const report = search({ items, amounts: { Arrow: 100 } });
    expect(report.styles.map(({ style }) => style)).not.toContain(id("Ranged"));
    const missing = report.unavailable.find(({ style }) => style === id("Ranged"));
    expect(missing?.reason).toContain("střelivo");
  });

  it("bonus setu převáží silnější jednotlivé kusy", () => {
    const parts = [
      gear("SetHelmet", "Helmet", { stats: { MeleeStrengthBonus: 1 } }),
      gear("SetTorso", "Torso", { stats: { MeleeStrengthBonus: 1 } }),
    ];
    const strong = [
      gear("StrongHelmet", "Helmet", { stats: { MeleeStrengthBonus: 8 } }),
      gear("StrongTorso", "Torso", { stats: { MeleeStrengthBonus: 8 } }),
    ];
    const setBonuses: GameData["setBonuses"] = [
      {
        id: id("Set"),
        name: "Set",
        items: parts.map((item) => item.id),
        tiers: [
          {
            itemCount: 2,
            bonuses: { modifiers: [bonus("FlatMaxHit", 90)], effects: [], unsupportedEffects: 0 },
          },
        ],
      },
    ];
    const items = [sword, ...parts, ...strong];
    const pick = (data: Partial<GameData>) =>
      names(byStyle(search({ items, data }), "Melee").equipment);
    expect(pick({ setBonuses })).toEqual(["SetHelmet", "Sword", "SetTorso"]);
    expect(pick({})).toEqual(["StrongHelmet", "Sword", "StrongTorso"]);
  });

  it("použije i kusy z uložených sestav a vypíše změny po slotech", () => {
    const old = gear("OldHelmet", "Helmet", { stats: { MeleeStrengthBonus: 1 } });
    const stored = gear("StoredHelmet", "Helmet", { stats: { MeleeStrengthBonus: 30 } });
    const { own, known, foe } = setUp({
      items: [sword, old, stored],
      worn: [worn("Weapon", "Sword"), worn("Helmet", "OldHelmet")],
      state: { bank: [] },
    });
    const [loadout] = own.loadouts;
    const loadouts = [{ ...loadout, equipment: [worn("Helmet", "StoredHelmet")] }];
    const report = bestGear({ ...own, loadouts } as GameState, known, foe.id);
    expect(report && byStyle(report, "Melee").changes).toEqual([
      { slot: id("Helmet"), from: old.id, to: stored.id },
    ]);
    expect(report?.current?.fight.killsPerHour).toBeLessThan(
      report?.styles[0]?.fight.killsPerHour ?? 0,
    );
  });

  it("nebezpečný souboj označí a u neznámých efektů neručí za bezpečí", () => {
    const deadly = { levels: quantities({ Hitpoints: 200, Attack: 200, Strength: 300 }) };
    expect(byStyle(search({ items: [sword], enemy: deadly }), "Melee").safety).toBe("unsafe");
    const weak = { levels: quantities({ Hitpoints: 1, Attack: 1, Strength: 1, Defence: 1 }) };
    expect(byStyle(search({ items: [sword], enemy: weak }), "Melee").safety).toBe("safe");
    const passive = {
      id: id("Curse"),
      name: "Curse",
      bonuses: { modifiers: [], effects: [], unsupportedEffects: 1 },
    };
    const report = search({
      items: [sword],
      enemy: { ...weak, passives: [passive.id] },
      data: { combat: { ...combat, passives: new Map([[passive.id, passive]]) } },
    });
    expect(byStyle(report, "Melee").safety).toBe("unknown");
  });

  it("po vypršení času vrátí použitelnou sestavu a přizná neúplnost", () => {
    const items = [
      sword,
      ...["Helmet", "Torso", "Offhand"].flatMap((type) =>
        Array.from({ length: 9 }, (_, index) =>
          gear(`${type}${index}`, type, {
            stats: { SlashAttackBonus: index * 3, SlashDefenceBonus: 30 - index * 3 },
          }),
        ),
      ),
    ];
    let time = 0;
    const report = search({ items, options: { now: () => ++time, searchMs: 0 } });
    const found = byStyle(report, "Melee");
    expect(found.exhaustive).toBe(false);
    expect(found.fight.winnable).toBe(true);
    expect(names(found.equipment)).toHaveLength(4);
    expect(byStyle(search({ items }), "Melee").exhaustive).toBe(true);
  });

  it("rychlé hledání nezahodí útok kvůli obraně, která je k ničemu", () => {
    // Obrana má víc vlastností než útok, takže při stejných vahách vždycky převáží.
    const items = ["Helmet", "Torso", "Offhand"].flatMap((type, slot) =>
      [0, 1, 2, 3, 4, 5, 6, 7].map((step) =>
        gear(`${type}${step}`, type, {
          // Každý kus chrání jinak, takže je kombinací k porovnání hodně.
          stats: {
            MeleeStrengthBonus: 60 - 7 * step - slot,
            SlashDefenceBonus: 10 * step + slot,
          },
          modifiers: [
            bonus("FlatMaxHitpoints", step && 5 + ((step * 3) % 8)),
            bonus("FlatProtectionRating", step && 5 + ((step * 5) % 8)),
          ],
        }),
      ),
    );
    const setup: Setup = {
      items: [sword, ...items],
      enemy: { levels: quantities({ Hitpoints: 200 }) },
    };
    const full = byStyle(search(setup), "Melee").fight.killsPerHour;
    const quick = byStyle(search({ ...setup, options: { effort: "quick" } }), "Melee");
    expect(quick.fight.killsPerHour).toBeGreaterThan(full * 0.97);
  });

  // Výběry, ve kterých samotné ořezané hledání skončilo o 2 až 3 % pomalejší.
  it.each([5, 10])(
    "rychlé hledání nenechá ve slotu kus, který souboj zdržuje (výběr %i)",
    (seed) => {
      let state = seed;
      const next = (from: number, to: number) => {
        state = (state * 48271) % 2147483647;
        return from + (state % (to - from + 1));
      };
      // Jako kouzelnický klobouk u luku: chrání, ale kazí útok.
      const items = ["Helmet", "Torso", "Offhand"].flatMap((type) =>
        Array.from({ length: 9 }, (_, index) =>
          gear(`${type}${index}`, type, {
            stats: {
              SlashAttackBonus: next(-20, 10),
              MeleeStrengthBonus: next(-5, 15),
              SlashDefenceBonus: next(0, 40),
            },
            modifiers: [
              bonus("FlatMaxHitpoints", next(0, 10)),
              bonus("FlatProtectionRating", next(0, 90)),
            ],
          }),
        ),
      );
      const setup: Setup = {
        items: [sword, ...items],
        enemy: { levels: quantities({ Hitpoints: 200, Defence: 20 }) },
      };
      const full = byStyle(search(setup), "Melee").fight.killsPerHour;
      const quick = byStyle(search({ ...setup, options: { effort: "quick" } }), "Melee");
      expect(quick.exhaustive).toBe(false);
      expect(quick.fight.killsPerHour).toBeGreaterThan(full * 0.99);
    },
  );

  it("kvůli zanedbatelnému zrychlení nechá nasazené vybavení", () => {
    const old = gear("Old", "Helmet", { modifiers: [bonus("PercentMaxHit", 0.5)] });
    const slightly = gear("Slightly", "Helmet", { modifiers: [bonus("PercentMaxHit", 0.52)] });
    const much = gear("Much", "Helmet", { modifiers: [bonus("PercentMaxHit", 3)] });
    const helmet = (items: Item[], tolerance: number) => {
      const { own, known, foe } = setUp({
        items: [sword, old, ...items],
        enemy: { levels: quantities({ Hitpoints: 200 }) },
      });
      const equipment = [worn("Weapon", sword.name), worn("Helmet", old.name)];
      const report = bestGear({ ...own, equipment }, known, foe.id, { tolerance });
      const [first] = report?.styles ?? [];
      return { put: names(first?.equipment ?? []), changes: first?.changes.length };
    };
    expect(helmet([slightly], 0).put).toContain("Slightly");
    expect(helmet([slightly], 0.05)).toEqual({ put: expect.arrayContaining(["Old"]), changes: 0 });
    expect(helmet([much], 0.05).put).toContain("Much");
  });

  it("mezi stejně dobrými kusy nechá ty nasazené", () => {
    const [mine, twin] = ["Zzz", "Aaa"].map((name) =>
      gear(name, "Helmet", { stats: { MeleeStrengthBonus: 5 } }),
    ) as [Item, Item];
    const strong = gear("Strong", "Torso", { stats: { MeleeStrengthBonus: 80 } });
    const { own, known, foe } = setUp({ items: [sword, twin, mine, strong] });
    const equipment = [worn("Weapon", sword.name), worn("Helmet", mine.name)];
    const [best] = bestGear({ ...own, equipment }, known, foe.id)?.styles ?? [];
    expect(best?.changes).toEqual([{ slot: id("Torso"), from: null, to: strong.id }]);
  });

  it("neznámý nepřítel nemá žádnou radu", () => {
    const { own, known } = setUp({ items: [sword] });
    expect(bestGear(own, known, id("Nobody"))).toBeNull();
  });
});
