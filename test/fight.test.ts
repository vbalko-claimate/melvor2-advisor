import { describe, expect, it } from "vitest";
import type { GameId, Quantity } from "../src/contracts/common.js";
import type {
  Attack,
  AttackStance,
  Bonuses,
  CombatArea,
  CombatEffect,
  CombatRules,
  Enemy,
  EquipmentInfo,
  GameData,
  Item,
  Modifier,
  TriggeredEffect,
} from "../src/contracts/game-data.js";
import type { GameState } from "../src/contracts/game-state.js";
import { estimateFight } from "../src/engine/fight.js";
import { normalizeGameData } from "../src/game-data/normalize.js";
import { decodeState } from "../src/save-reader/decode-state.js";
import { parseRawSave } from "../src/save-reader/parse-save.js";
import { id, sourceData } from "./support/game-data-source.js";
import { writeRawSave } from "./support/save-writer.js";

const NORMAL = id("Normal");
const none: Bonuses = { modifiers: [], effects: [], unsupportedEffects: 0 };
const quantities = (values: Record<string, number>): Quantity[] =>
  Object.entries(values).map(([name, quantity]) => ({ id: id(name), quantity }));

const modifier = (
  name: string,
  value: number,
  changes: Partial<Modifier> & { on?: "Player" | "Enemy" | "Action" } = {},
): Modifier => {
  const { on = "Player", ...rest } = changes;
  return {
    stat: { type: id("Character"), name },
    value,
    target: { entity: id("Combat"), component: on },
    scope: [],
    perLevelOf: null,
    condition: null,
    unsupportedCondition: false,
    ...rest,
  };
};

const stance = (name: string, style: string, experience: Record<string, number>): AttackStance => ({
  id: id(name),
  name,
  style: id(style),
  accuracyStat: id(`${name}AttackBonus`),
  evasionStat: id(`${name}DefenceBonus`),
  experience: Object.entries(experience).map(([skill, perDamage]) => ({
    skill: id(skill),
    perDamage,
  })),
  bonuses: none,
});
const levels = (name: string) => [{ level: id(name), ratio: 1 }];
const style = {
  intervalStat: id("AttackInterval"),
  armourStat: id("Armour"),
  wardStat: id("MaximumWard"),
  hitpointsLevel: id("Hitpoints"),
};
const attack = (name: string, changes: Partial<Attack>): Attack => ({
  id: id(name),
  name,
  unavoidable: false,
  hits: [{ damage: [{ type: "normal", percent: 1 }], delayMs: 0 }],
  preHit: [],
  onHit: [],
  unsupportedEffects: 0,
  ...changes,
});
const rules: CombatRules = {
  slots: [],
  prayerSlots: [],
  beltSlots: [],
  styles: new Map([
    [
      id("Melee"),
      {
        ...style,
        accuracyLevels: levels("Attack"),
        evasionLevels: levels("Defence"),
        maxHit: { type: "strength", stat: id("MeleeStrengthBonus"), levels: levels("Strength") },
        usesSpells: false,
      },
    ],
    [
      id("Magic"),
      {
        ...style,
        accuracyLevels: levels("Magic"),
        evasionLevels: [
          { level: id("Defence"), ratio: 0.3 },
          { level: id("Magic"), ratio: 0.7 },
        ],
        maxHit: {
          type: "spell",
          stat: id("SpellMaxHit"),
          bonusStat: id("MagicDamageBonus"),
          levels: levels("Magic"),
        },
        usesSpells: true,
      },
    ],
  ]),
  stances: new Map(
    [
      stance("Slash", "Melee", { Hitpoints: 0.133, Attack: 0.12, Strength: 0.28 }),
      stance("Stab", "Melee", { Attack: 0.4 }),
      stance("Offensive", "Magic", { Magic: 0.4 }),
    ].map((entry) => [entry.id, entry]),
  ),
  weaponStances: new Map<GameId, GameId[]>([
    [id("Sword"), [id("Stab"), id("Slash")]],
    [id("Wand"), [id("Offensive")]],
  ]),
  stats: new Map(
    ["MeleeStrengthBonus", "SlashAttackBonus", "SlashDefenceBonus"].map((name) => [
      id(name),
      { isPercent: false, allowNegative: true },
    ]),
  ),
  spells: new Map([
    [
      id("Bolt"),
      {
        id: id("Bolt"),
        name: "Bolt",
        element: id("Fire"),
        stats: quantities({ SpellMaxHit: 100 }),
        ratings: { power: [], protection: [] },
        runes: [],
        requirements: [],
        attack: null,
      },
    ],
  ]),
  attacks: new Map(
    [
      attack("Return", {
        hits: [
          { damage: [{ type: "normal", percent: 2 }], delayMs: 0 },
          { damage: [{ type: "normal", percent: 0 }], delayMs: 2000 },
        ],
      }),
      attack("Smash", { hits: [{ damage: [{ type: "maxHit", percent: 3 }], delayMs: 0 }] }),
      attack("Venom", { unsupportedEffects: 1 }),
    ].map((entry) => [entry.id, entry]),
  ),
  effects: new Map(),
  passives: new Map(),
  areas: new Map(),
  matchups: [],
};

interface Setup {
  weapon?: Partial<EquipmentInfo>;
  modifiers?: Modifier[];
  enemy?: Partial<Enemy>;
  combat?: Partial<CombatRules>;
  state?: Partial<GameState>;
}

const base = normalizeGameData(sourceData(), "test");
const empty = decodeState(parseRawSave(writeRawSave({ entities: {} })));

/** Meč, který vždy zasáhne přesně za max hit 22 a útočí po dvou sekundách. */
function fight({ weapon, modifiers = [], enemy, combat, state }: Setup = {}) {
  const sword: Item = {
    id: id("Blade"),
    name: "Blade",
    sellsFor: null,
    tool: null,
    bait: null,
    food: null,
    healing: null,
    trap: null,
    equipment: {
      type: id("Weapon"),
      occupiesSlots: [],
      requirements: [],
      stats: quantities({ AttackInterval: 2000, MeleeStrengthBonus: -64 }),
      ratings: { power: [], protection: [] },
      bonuses: {
        modifiers: [modifier("FlatHitChance", 1), modifier("MinHitBasedOnMaxHit", 1), ...modifiers],
        effects: [],
        unsupportedEffects: 0,
      },
      weaponType: id("Sword"),
      damageType: NORMAL,
      element: id("Neutral"),
      attacks: [],
      ammoType: null,
      requiredAmmoType: null,
      ...weapon,
    },
  };
  const rat: Enemy = {
    id: id("Rat"),
    name: "Rat",
    levels: quantities({ Hitpoints: 5, Attack: 1, Strength: 1, Defence: 1, Magic: 1 }),
    stats: quantities({ AttackInterval: 3000 }),
    ratings: { power: [], protection: [] },
    damageType: NORMAL,
    element: id("Neutral"),
    stances: [{ stance: id("Slash"), weight: 1 }],
    attacks: [],
    passives: [],
    requirements: [],
    drops: [],
    currencyRewards: [],
    ...enemy,
  };
  const data: GameData = {
    ...base,
    items: new Map([[sword.id, sword]]),
    enemies: new Map([[rat.id, rat]]),
    setBonuses: [],
    combat: { ...rules, ...combat },
  };
  const result = estimateFight(
    {
      ...empty,
      skills: ["Hitpoints", "Attack", "Strength", "Defence", "Magic"].map((name) => ({
        id: id(name),
        level: 10,
        experience: 0,
      })),
      equipment: [{ slot: id("Weapon"), item: sword.id, quantity: 1, occupiedByOtherSlot: false }],
      stances: [{ weaponType: id("Sword"), stance: id("Slash") }],
      ...state,
    },
    data,
    rat.id,
  );
  if (!result) throw new Error("souboj nejde spočítat");
  return result;
}
// Úroveň síly 10 a bonus -64: 22 + 10 - 27 = 5. Ostatní dodá pevný bonus.
const HIT_25 = modifier("FlatMaxHit", 20);

/** Mangrove Caterpillar. Jeho postoj Block tu zastupuje Slash. */
const ENEMY_FROM_SCREEN: Partial<Enemy> = {
  levels: quantities({ Hitpoints: 23, Attack: 49, Strength: 46, Defence: 40 }),
  stats: quantities({
    AttackInterval: 2800,
    SlashAttackBonus: 74,
    SlashDefenceBonus: 116,
    MeleeStrengthBonus: 85,
  }),
  ratings: {
    power: [{ id: NORMAL, quantity: 1173 }],
    protection: [{ id: NORMAL, quantity: 110 }],
  },
};

describe("estimateFight", () => {
  it("spočítá dobu zabití, prodlevu a XP", () => {
    // 50 zdraví po 25 jsou dva útoky.
    const result = fight({ modifiers: [HIT_25] });
    expect(result.player).toMatchObject({
      minHit: 25,
      maxHit: 25,
      hitChance: 1,
      maxHitpoints: 100,
    });
    expect(result).toMatchObject({ winnable: true, killTimeMs: 4000, spawnMs: 3000 });
    expect(result.killsPerHour).toBeCloseTo(3600 / 7);
    const [hitpoints, attackXp, strength] = result.experiencePerHour;
    expect(hitpoints?.value).toBeCloseTo((50 * 0.133 * 3600) / 7);
    expect(attackXp?.value).toBeCloseTo((50 * 0.12 * 3600) / 7);
    expect(strength?.value).toBeCloseTo((50 * 0.28 * 3600) / 7);
  });

  it("dá pro stejný vstup vždy stejný výsledek", () => {
    const setup: Setup = { modifiers: [modifier("FlatHitChance", -0.6)] };
    expect(fight(setup)).toEqual(fight(setup));
  });

  it("náhodný souboj se blíží střední hodnotě", () => {
    // Jediný zásah stačí a padne s pravděpodobností 0,5, průměr jsou dva útoky.
    const enemy = { stats: quantities({ AttackInterval: 3000, SlashDefenceBonus: -64 }) };
    const result = fight({
      modifiers: [modifier("FlatMaxHit", 100), modifier("FlatHitChance", -1.5)],
      enemy,
    });
    expect(result.player.hitChance).toBeCloseTo(0.5, 2);
    expect(result.killTimeMs / 4000).toBeCloseTo(1, 1);
  });

  it("započte kritický zásah, odolnost a trojúhelník stylů", () => {
    const matchup = {
      id: id("Edge"),
      name: "Edge",
      dimension: "style" as const,
      player: id("Melee"),
      enemy: id("Melee"),
      bonuses: {
        modifiers: [modifier("MaxHitCombatTriangle", 0.2)],
        effects: [],

        unsupportedEffects: 0,
      },
    };
    const result = fight({
      weapon: { ratings: { power: [{ id: NORMAL, quantity: 100 }], protection: [] } },
      modifiers: [],
      enemy: { ratings: { power: [], protection: [{ id: NORMAL, quantity: 100 }] } },
      combat: { matchups: [matchup] },
    });
    expect(result.opponent.resistance).toBe(0.5);
    expect(result.player).toMatchObject({ maxHit: 6, maxHitDealt: 3 });
    // 25 × 1,5 = 37, na druhý útok už stačí.
    const critical = fight({ modifiers: [HIT_25, modifier("FlatCriticalHitChance", 1)] });
    expect(critical.killTimeMs).toBe(4000);
    const enemy = { levels: quantities({ Hitpoints: 7 }) };
    expect(fight({ modifiers: [HIT_25], enemy }).killTimeMs).toBe(6000);
    expect(
      fight({ modifiers: [HIT_25, modifier("FlatCriticalHitChance", 1)], enemy }).killTimeMs,
    ).toBe(4000);
  });

  it("ward zpočátku pohltí skoro vše a za jeho ubrání jsou XP navíc", () => {
    // Zásahy 1, 12 a pak dvakrát 25: s wardem 2 čtyři útoky místo dvou.
    const enemy = { stats: quantities({ AttackInterval: 3000, MaximumWard: 2 }) };
    const result = fight({ modifiers: [HIT_25], enemy });
    expect(result.killTimeMs).toBe(8000);
    const [hitpoints] = result.experiencePerHour;
    expect((hitpoints?.value ?? 0) / result.killsPerHour).toBeCloseTo(0.133 * (50 + 100));
  });

  it("brnění platí, dokud ho silný zásah neprorazí", () => {
    const enemy = (armour: number) => ({
      stats: quantities({ AttackInterval: 3000, Armour: armour }),
    });
    // 25 − 10 = 15 ≥ 10, další zásahy už berou 25: 15 + 25 + 10.
    expect(fight({ modifiers: [HIT_25], enemy: enemy(10) }).killTimeMs).toBe(6000);
    // 25 − 20 = 5 brnění nikdy neprorazí, 50 ÷ 5 je deset útoků.
    expect(fight({ modifiers: [HIT_25], enemy: enemy(20) }).killTimeMs).toBe(20_000);
  });

  it("bumerang dá dvojnásobek a pak se vrací", () => {
    const attacks = [{ attack: id("Return"), chance: 1 }];
    const result = fight({ weapon: { attacks }, modifiers: [HIT_25] });
    expect(result).toMatchObject({ killTimeMs: 2000, player: { maxHitDealt: 50 } });
    // Druhý útok začne až po návratu: 2 s + 2 s návrat + 2 s.
    const enemy = { levels: quantities({ Hitpoints: 10 }) };
    expect(fight({ weapon: { attacks }, modifiers: [HIT_25], enemy }).killTimeMs).toBe(6000);
  });

  it("spočítá přijaté poškození, přežití a nejtvrdší zásah", () => {
    const sure = [
      modifier("FlatHitChance", 1, { on: "Enemy" }),
      modifier("MinHitBasedOnMaxHit", 1, { on: "Enemy" }),
    ];
    const enemy = {
      levels: quantities({ Hitpoints: 10, Attack: 1, Strength: 1, Defence: 1 }),
      stats: quantities({ AttackInterval: 3000, MeleeStrengthBonus: 0 }),
      attacks: [{ attack: id("Smash"), chance: 0 }],
    };
    // Čtyři útoky trvají 8 s, soupeř stihne dva po 23.
    const result = fight({ modifiers: [HIT_25, ...sure], enemy });
    expect(result).toMatchObject({
      damageTakenPerKill: 46,
      hardestHitTaken: 23,
      survivalChance: 1,
    });
    expect(result.damageTakenPerHour).toBeCloseTo(46 * result.killsPerHour);
    const smash = { ...enemy, attacks: [{ attack: id("Smash"), chance: 1 }] };
    expect(fight({ modifiers: [HIT_25, ...sure], enemy: smash })).toMatchObject({
      damageTakenPerKill: 138,
      hardestHitTaken: 69,
      survivalChance: 0,
    });
  });

  it("imunitního nepřítele porazit nejde", () => {
    const immunity = modifier("ImmunityFrom", 1, {
      on: "Enemy",
      scope: [{ dimension: "CombatStyle", id: id("Melee") }],
    });
    const result = fight({ modifiers: [HIT_25, immunity] });
    expect(result).toMatchObject({ winnable: false, killsPerHour: 0, damageTakenPerHour: 0 });
    expect(result.player.hitChance).toBe(0);
  });

  it("úhyb proti stylu se řídí stylem soupeře", () => {
    const evasion = (name: string) =>
      fight({
        modifiers: [
          modifier("PercentEvasionRating", 1, {
            scope: [{ dimension: "CombatStyle", id: id(name) }],
          }),
        ],
      }).player.evasion;
    expect(evasion("Melee")).toBe(2 * evasion("Magic"));
  });

  it("tma ubírá přesnost, dokud ji nevyrovná světlo", () => {
    const cave = {
      id: id("Cave"),
      name: "Cave",
      category: null,
      enemies: [id("Rat")],
      darkness: 10,
      passives: [],
      effect: null,
      requirements: [],
    };
    const combat = { areas: new Map([[cave.id, cave]]) };
    const lit = fight().player.accuracy;
    expect(fight({ combat }).player.accuracy).toBe(lit / 2);
    expect(fight({ combat }).area).toBe(cave.id);
    expect(fight({ combat, modifiers: [modifier("FlatLight", 10)] }).player.accuracy).toBe(lit);
  });

  it("bonus na úkol od Slayer mastera započte jen proti nepříteli z úkolu", () => {
    const modifiers = [
      HIT_25,
      modifier("FlatMaxHit", 5, { condition: { type: "slayerTask", style: null } }),
    ];
    const task = { master: id("Kuren"), enemy: id("Rat"), killed: 0, total: 9, active: false };
    const onTask = fight({ modifiers, state: { slayerTasks: [task] } });
    expect(onTask.player.maxHit).toBe(30);
    expect(onTask.applied).toContainEqual({ source: "Blade", stat: "FlatMaxHit", value: 5 });
    const other = fight({ modifiers, state: { slayerTasks: [{ ...task, enemy: id("Bee") }] } });
    expect(other.player.maxHit).toBe(25);
    // Nesplněná podmínka není mezera ve výpočtu, do rozpisu nepatří.
    expect(other.notApplied).toEqual([]);
  });

  it("bonus podle oblasti v neznámé oblasti ohlásí", () => {
    const condition = { type: "area", area: null, category: id("DarkAreas") } as const;
    const { player, notApplied } = fight({
      modifiers: [HIT_25, modifier("FlatMaxHit", 5, { condition })],
    });
    expect(player.maxHit).toBe(25);
    expect(notApplied[0]?.reason).toContain("podmínky");
  });

  it("efekt oblasti vypne i nákup bez uvedeného cíle", () => {
    const bog: CombatArea = {
      id: id("Bog"),
      name: "Bog",
      category: null,
      enemies: [id("Rat")],
      darkness: 0,
      passives: [],
      effect: {
        modifiers: [modifier("FlatMaxHit", -10)],
        effects: [],
        unsupportedEffects: 0,
      },
      requirements: [],
    };
    const combat = { areas: new Map([[bog.id, bog]]) };
    const removal = modifier("DisableAreaEffect", 1, {
      target: null,
      scope: [{ dimension: "Area", id: bog.id }],
    });
    expect(fight({ combat, modifiers: [HIT_25] }).player.maxHit).toBe(15);
    expect(fight({ combat, modifiers: [HIT_25, removal] }).player.maxHit).toBe(25);
  });

  it("ohlásí, co do výpočtu nezapočetl", () => {
    const { applied, notApplied, confidence } = fight({
      modifiers: [
        modifier("PercentMaxHit", 0.5, { unsupportedCondition: true }),
        modifier("DoubleDamageChance", 0.1),
        modifier("FlatMaxHit", 9, { scope: [{ dimension: "CombatStyle", id: id("Magic") }] }),
        HIT_25,
      ],
      enemy: { attacks: [{ attack: id("Venom"), chance: 0.2 }] },
    });
    expect(confidence).toBe("estimate");
    expect(applied).toContainEqual({ source: "Blade", stat: "FlatMaxHit", value: 20 });
    // Bonus pro jiný styl do rozpisu nepatří.
    expect(applied).not.toContainEqual({ source: "Blade", stat: "FlatMaxHit", value: 9 });
    expect(notApplied.map(({ source }) => source)).toEqual(["Blade", "Blade", "Rat"]);
    expect(notApplied[0]?.reason).toContain("podmínky");
    expect(notApplied[2]?.reason).toContain("Venom");
  });

  it("započte bonus k XP a ohlásí ten s podmínkou", () => {
    const xp = (value: number, unsupportedCondition: boolean) =>
      modifier("PercentXPGained", value, {
        target: { entity: id("Attack"), component: "Experience" },
        unsupportedCondition,
      });
    const result = fight({ modifiers: [HIT_25, xp(0.1, false), xp(0.5, true)] });
    const attackXp = result.experiencePerHour.find(({ skill }) => skill === id("Attack"));
    expect((attackXp?.value ?? 0) / result.killsPerHour).toBeCloseTo(50 * 0.12 * 1.1);
    expect(result.notApplied).toHaveLength(1);
  });

  it("magie potřebuje kouzlo a bere si z něj živel", () => {
    const wand = { weaponType: id("Wand"), stats: quantities({ AttackInterval: 2000 }) };
    expect(() => fight({ weapon: wand, state: { spell: null } })).toThrow();
    const result = fight({ weapon: wand, state: { spell: id("Bolt") } });
    // 100 × (1 + 11 ÷ 200) = 105.
    expect(result.player).toMatchObject({ element: id("Fire"), maxHit: 105 });
  });

  it("dá stejná čísla jako bojová obrazovka hry", () => {
    // Mithril Sword proti Mangrove Caterpillar, viz docs/07-combat-control.md.
    const result = fight({
      weapon: {
        stats: quantities({
          AttackInterval: 2700,
          SlashAttackBonus: 99,
          MeleeStrengthBonus: 38,
          SlashDefenceBonus: 155,
        }),
        ratings: {
          power: [{ id: NORMAL, quantity: 1148 }],
          protection: [{ id: NORMAL, quantity: 617 }],
        },
        bonuses: {
          modifiers: [modifier("FlatMinHit", 5), modifier("FlatPowerRating", 15)],
          effects: [],
          unsupportedEffects: 0,
        },
      },
      state: {
        skills: Object.entries({ Hitpoints: 51, Attack: 47, Strength: 44, Defence: 46 }).map(
          ([name, level]) => ({ id: id(name), level, experience: 0 }),
        ),
      },
      enemy: ENEMY_FROM_SCREEN,
    });
    expect(result.player).toMatchObject({
      accuracy: 9128,
      maxHitpoints: 510,
      attackIntervalMs: 2700,
      minHit: 6,
      maxHit: 102,
      maxHitDealt: 93,
    });
    expect(result.player.hitChance).toBeCloseTo(0.52, 2);
    expect(result.player.resistance).toBeCloseTo(0.34, 2);
    expect(result.opponent.resistance).toBeCloseTo(0.09, 2);
    expect(result.opponent).toMatchObject({ accuracy: 8004, maxHitDealt: 98 });
    expect(result.opponent.hitChance).toBeCloseTo(0.33, 2);
  });
});

describe("bojové efekty", () => {
  const effect = (name: string, changes: Partial<CombatEffect>): [string, CombatEffect] => [
    name,
    {
      id: id(name),
      name,
      type: "turns",
      turns: 1,
      stacks: { min: 1, max: 1 },
      maxStacks: 1,
      modifiers: [],
      ticks: null,
      amount: null,
      heals: false,
      next: null,
      ...changes,
    },
  ];
  const effects = new Map([
    effect("Regrow", {
      type: "endOfTurn",
      turns: null,
      amount: { of: "source", type: "hitpoints", value: 0.05 },
      heals: true,
    }),
    effect("Slow", { modifiers: [modifier("PercentAttackInterval", 1)] }),
    effect("Stun", { type: "stun", modifiers: [modifier("PercentDamageTaken", 1)] }),
    effect("Venom", {
      type: "overTime",
      turns: null,
      ticks: { intervalMs: 1000, count: 3 },
      amount: { of: "source", type: "fixed", value: 10 },
    }),
    effect("Blast", {
      type: "endOfTurn",
      turns: null,
      amount: { of: "source", type: "fixed", value: 40 },
    }),
    effect("Riddle", { type: "unsupported" }),
  ]);
  const use = (name: string, changes: Partial<TriggeredEffect> = {}): TriggeredEffect => ({
    effect: name,
    owner: "Player",
    to: "target",
    chance: 1,
    turns: null,
    stacks: null,
    trigger: "hit",
    condition: null,
    ...changes,
  });
  /** Meč za 25 po dvou sekundách proti nepříteli se 100 zdravím, který útočí po třech. */
  const duel = (uses: TriggeredEffect[], modifiers: Modifier[] = []) => {
    const passive = {
      id: id("Trait"),
      name: "Trait",
      bonuses: { modifiers: [], effects: uses, unsupportedEffects: 0 },
    };
    return fight({
      modifiers: [HIT_25, ...modifiers],
      enemy: {
        levels: quantities({ Hitpoints: 10, Attack: 1, Strength: 1, Defence: 1 }),
        passives: [passive.id],
      },
      combat: { effects, passives: new Map([[passive.id, passive]]) },
    });
  };

  it("bez efektů padne nepřítel na čtvrtý útok", () => {
    expect(duel([]).killTimeMs).toBe(8000);
  });

  it("léčení přijde na konci tahu nepřítele", () => {
    // 100 → 75 → +3 → 53 → 28 → +1 → 4 → pátý útok.
    const result = duel([use("Regrow", { owner: "Enemy", to: "self", trigger: "start" })]);
    expect(result).toMatchObject({ killTimeMs: 10_000, enemyEffects: false });
    expect(result.applied).toContainEqual({
      source: "Trait (vlastnost nepřítele): Regrow",
      stat: "EffectChance",
      value: 1,
    });
  });

  it("zpomalení platí až od dalšího tahu a dokud trvá, neobnoví se", () => {
    // Útoky ve 2, 6, 8 a 12 s.
    expect(duel([use("Slow", { to: "self", trigger: "attack" })]).killTimeMs).toBe(12_000);
  });

  it("omráčený nepřítel neútočí a bere víc", () => {
    const sure = modifier("FlatHitChance", 1, { on: "Enemy" });
    // 25, pak 50 během omráčení, které skončí v 5 s, a zase 25.
    expect(duel([use("Stun")], [sure])).toMatchObject({
      killTimeMs: 6000,
      damageTakenPerKill: 0,
    });
    expect(duel([], [sure]).damageTakenPerKill).toBeGreaterThan(0);
  });

  it("jed ubírá v intervalech a odolnost vůči němu ho zruší", () => {
    // 25 + 3 × 10 + 25 a v 6 s další zásah.
    expect(duel([use("Venom")]).killTimeMs).toBe(6000);
    const avoidance = modifier("AvoidanceChance", 1, {
      on: "Enemy",
      scope: [{ dimension: "Effect", id: id("Venom") }],
    });
    expect(duel([use("Venom")], [avoidance]).killTimeMs).toBe(8000);
  });

  it("odolnost poškození z jedu snižuje", () => {
    const tough = modifier("FlatResistance", 0.5, { on: "Enemy" });
    const [plain, weakened] = [duel([], [tough]), duel([use("Venom")], [tough])];
    // Tři intervaly po 5 místo 10.
    expect(plain.player.maxHitDealt).toBeLessThan(25);
    expect(weakened.killTimeMs).toBeGreaterThan(duel([use("Venom")]).killTimeMs);
  });

  it("jed nepřítele působí v dlouhém souboji pořád a doznívá i po něm", () => {
    const sure = modifier("FlatHitChance", 1, { on: "Enemy" });
    const venom = use("Venom", { owner: "Enemy", trigger: "attack" });
    const extra = (hitpoints: number) => {
      const long = modifier("FlatMaxHitpoints", hitpoints, { on: "Enemy" });
      const [with_, without] = [duel([venom], [sure, long]), duel([], [sure, long])];
      return (with_.damageTakenPerKill - without.damageTakenPerKill) / with_.killTimeMs;
    };
    // Postava by v dlouhém souboji bez jídla dávno umřela, jed ji ale zraňuje dál.
    expect(extra(100_000)).toBeGreaterThan(0.8 * extra(0));
    expect(extra(100_000)).toBeGreaterThan(0);
  });

  it("šance stejného efektu ze dvou zdrojů se sečtou", () => {
    const half = use("Venom", { chance: 0.5 });
    expect(duel([half, half]).killTimeMs).toBe(duel([use("Venom")]).killTimeMs);
  });

  it("výbuch po smrti nepřítele zraní postavu", () => {
    const blast = duel([use("Blast", { owner: "Enemy", trigger: "death" })]);
    expect(blast.damageTakenPerKill - duel([]).damageTakenPerKill).toBeCloseTo(40);
  });

  it("vysávání vrací část způsobeného poškození", () => {
    const drain = modifier("FlatCombatStatValue", 1, {
      scope: [{ dimension: "CombatStat", id: id("Lifesteal") }],
    });
    const sure = modifier("FlatHitChance", 1, { on: "Enemy" });
    expect(duel([], [sure, drain]).damageTakenPerKill).toBeLessThan(
      duel([], [sure]).damageTakenPerKill,
    );
  });

  it("neznámý efekt ohlásí a za bezpečí neručí", () => {
    const result = duel([use("Riddle", { owner: "Enemy" })]);
    expect(result.enemyEffects).toBe(true);
    expect(result.notApplied).toContainEqual({
      source: "Trait (vlastnost nepřítele)",
      reason: "efekt Riddle výpočet zatím neumí.",
    });
  });

  it("efekt oblasti jde vypnout nákupem", () => {
    const area = {
      id: id("Bog"),
      name: "Bog",
      category: null,
      enemies: [id("Rat")],
      darkness: 0,
      passives: [],
      effect: {
        modifiers: [],
        effects: [use("Slow", { to: "self", trigger: "attack" })],
        unsupportedEffects: 0,
      },
      requirements: [],
    };
    const combat = { effects, areas: new Map([[area.id, area]]) };
    const removal = modifier("DisableAreaEffect", 1, {
      target: { entity: id("Combat"), component: "Areas" },
      scope: [{ dimension: "Area", id: area.id }],
    });
    expect(fight({ modifiers: [HIT_25], combat }).killTimeMs).toBe(6000);
    expect(fight({ modifiers: [HIT_25, removal], combat }).killTimeMs).toBe(4000);
  });
});
