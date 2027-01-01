import type { FightEstimate, GearAdvice, IdleCheck } from "../contracts/advice.js";
import type { GameId, Quantity } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { EquippedItem, GameState } from "../contracts/game-state.js";
import { experienceForLevel, levelForExperience } from "../save-reader/experience.js";
import { type Aids, aidStock, aidsLast, lastingOnly, withAids } from "./aids.js";
import { type BonusPool, collectOtherBonuses } from "./bonuses.js";
import { AUTO_EAT_THRESHOLD, HIT_RESERVE, type Scout } from "./enemies.js";
import { estimateFight, findArea } from "./fight.js";
import { bestFightFor, experienceIn } from "./fight-options.js";
import { FOOD_RESERVE, type Supplier } from "./fight-supplies.js";
import { COMBAT, matchFighters } from "./fighters.js";
import { usesPerKill } from "./gear.js";
import { recallGear } from "./gear-memo.js";
import { plainName } from "./names.js";
import { ownedQuantities } from "./owned.js";
import { type Report, silent } from "./progress.js";

const HOUR = 3_600_000;
const WEAPON = "MelvorBase:Weapon" as GameId;
const AMMO = "MelvorBase:Ammo" as GameId;
const HITPOINTS = "MelvorBase:Hitpoints" as GameId;
/** Kolik času na trénink i na jednotlivé kusy se postupně zkouší. */
const BUDGETS = [0, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64, 128].map((hours) => hours * HOUR);
/** O kolik musí nejsilnější rána přesáhnout brnění. Jinak by souboj stál jen na efektech. */
const ARMOUR_RESERVE = 1.25;
/** Delší souboj s jídlem je moc nejistý. */
const MAX_FIGHT_MS = 10 * 60_000;
/** Na hledání zbytečných kusů a levelů stačí míň soubojů. */
const TRIAL_FIGHTS = 200;
/** Jak drahé kusy smí být, jako podíl doby přípravy. */
const SHARES = [1, 0.1, 0];
/** Kvůli menšímu zrychlení nestojí za to se převlékat. */
const SWAP_GAIN = 1.03;
const SWAP_GAIN_MS = 60_000;
const isQuickEnough = (worn: number, best: number) =>
  worn <= Math.max(best * SWAP_GAIN, best + SWAP_GAIN_MS);

/** Co chybí k tomu, aby hráč nepřítele porazil s jídlem. */
export interface Preparation {
  style: GameId;
  /** Kusy, které hráč ještě nemá. */
  items: { id: GameId; quantity: number }[];
  /** Jen levely, které je potřeba zvednout. */
  levels: { skill: GameId; level: number }[];
  /** Sestava a souboj po přípravě. */
  equipment: EquippedItem[];
  fight: FightEstimate;
  food: IdleCheck["food"];
  /** Runy a střelivo na jedno zabití. */
  uses: Quantity[];
}

/** Za jak dlouho jde předmět získat. Nekonečno, když to appka neumí. */
export type ItemCost = (item: GameId) => number;

interface Variant {
  style: GameId;
  levels: ReadonlyMap<GameId, number>;
  gear: Pick<GearAdvice, "equipment"> & {
    spell: GameId | null;
    stance: GameId;
    aids: Aids;
  };
  fight: FightEstimate;
  total: number;
}

/** Hledá nejkratší přípravu, po které jde nepřítele porazit s jídlem z banky. */
export class Preparer {
  readonly #state: GameState;
  readonly #data: GameData;
  readonly #scout: Scout;
  readonly #cost: ItemCost;
  readonly #other: BonusPool;
  readonly #owned: ReadonlyMap<GameId, number>;
  readonly #rates = new Map<GameId, { skill: number; hitpoints: number } | null>();
  #pool: { id: GameId; quantity: number; cost: number }[] | null = null;

  readonly #supplier: Supplier | null;
  readonly #report: Report;

  constructor(
    state: GameState,
    data: GameData,
    scout: Scout,
    cost: ItemCost,
    /** Bez něj musí být všechno jídlo už v bance. */
    supplier: Supplier | null = null,
    report: Report = silent,
  ) {
    this.#supplier = supplier;
    this.#report = report;
    this.#state = state;
    this.#data = data;
    this.#scout = scout;
    this.#cost = cost;
    this.#other = collectOtherBonuses(state, data, COMBAT);
    this.#owned = ownedQuantities(state);
  }

  /** Nejlepší příprava pro každý styl, od nejkratší. Prázdné, když žádná nestačí. */
  prepare(enemy: GameId, kills: number, only: GameId | null = null): Preparation[] {
    const best = new Map<GameId, Variant>();
    // Když nestačí ani největší příprava, menší nemá smysl zkoušet.
    const longest = BUDGETS.at(-1) ?? 0;
    for (const variant of this.#attempt(enemy, kills, only, longest)) {
      const known = best.get(variant.style);
      if (!known || variant.total < known.total) best.set(variant.style, variant);
    }
    if (best.size === 0) return [];
    for (const budget of BUDGETS.slice(0, -1)) {
      const shortest = Math.min(...[...best.values()].map(({ total }) => total));
      if (budget > shortest) break;
      for (const variant of this.#attempt(enemy, kills, only, budget)) {
        const known = best.get(variant.style);
        if (!known || variant.total < known.total) best.set(variant.style, variant);
      }
    }
    return [...best.values()]
      .sort((a, b) => a.total - b.total || a.style.localeCompare(b.style))
      .map((variant) => this.#result(variant, enemy));
  }

  /** Sestava z dnešních věcí, se kterou to s jídlem už jde. */
  today(enemy: GameId, kills: number, only: GameId | null = null): Preparation[] {
    return this.#scout.styles(enemy).flatMap(({ style, equipment, fight }) => {
      if (only && style !== only) return [];
      const gear = {
        equipment,
        spell: fight.spell,
        stance: fight.player.stance,
        aids: this.#aidsFor(fight, kills),
      };
      const best = this.#variant(enemy, kills, style, new Map(), gear);
      const worn = this.#worn(enemy, kills, style);
      const variant = worn && (!best || isQuickEnough(worn.total, best.total)) ? worn : best;
      return variant ? [this.#result(variant, enemy)] : [];
    });
  }

  /** To, co má hráč na sobě. S jídlem rozhoduje čas, ne šance přežít bez něj. */
  #worn(enemy: GameId, kills: number, style: GameId): Variant | null {
    const { equipment, spell } = this.#state;
    const now = estimateFight(this.#state, this.#data, enemy, {
      other: this.#other,
      fights: TRIAL_FIGHTS,
    });
    if (!now || this.#data.combat.stances.get(now.player.stance)?.style !== style) return null;
    const aids = this.#aidsFor(now, kills);
    const gear = { equipment, spell, stance: now.player.stance, aids };
    return this.#variant(enemy, kills, style, new Map(), gear);
  }

  #attempt(enemy: GameId, kills: number, only: GameId | null, budget: number): Variant[] {
    const styles = [...new Set([...this.#data.combat.stances.values()].map(({ style }) => style))];
    const pool = this.#items().filter(({ cost }) => cost <= budget);
    // Nejrychlejší sestava bývá zbytečně drahá, proto se zkouší i levnější nákupy a samotné levely.
    const pools = [...new Set(SHARES.map((share) => budget * share))].map((limit) =>
      pool.filter(({ cost }) => limit > 0 && cost <= limit),
    );
    const choices = pools.filter(({ length }, index) => pools[index - 1]?.length !== length);
    const tasks = styles.flatMap((style) => choices.map((items) => ({ style, items })));
    return tasks.flatMap(({ style, items }) => {
      if (only && style !== only) return [];
      const what = items.length > 0 ? `zbraně a vybavení, nových kusů ${items.length}` : "levely";
      const hours = String(budget / HOUR).replace(".", ",");
      const trial = budget > 0 ? `${what}, příprava do ${hours} h` : "to bez přípravy";
      this.#report(`${plainName(style)}: zkouším ${trial}.`);
      const levels = this.#levelsAfter(style, budget);
      const added = items.map(({ id, quantity }) => ({ id, quantity, tab: 0 }));
      const state = { ...this.#withLevels(levels), bank: [...this.#state.bank, ...added] };
      const options = { effort: "quick", other: this.#other, only: style } as const;
      const gear = recallGear(state, this.#data, enemy, options)?.styles.find(
        (entry) => entry.style === style,
      );
      if (!gear) return [];
      const { spell, player } = gear.fight;
      const start = this.#variant(enemy, kills, style, levels, {
        equipment: gear.equipment,
        spell,
        stance: player.stance,
        aids: this.#aidsFor(gear.fight, kills),
      });
      if (!start) return [];
      this.#report(`${plainName(style)}: vyřazuji, co k výhře potřeba není.`);
      return [this.#simplify(start, enemy, kills)];
    });
  }

  /** Vyhodí kusy a levely, bez kterých to vyjde celkově dřív. */
  #simplify(start: Variant, enemy: GameId, kills: number): Variant {
    let best = start;
    const attempt = (levels: ReadonlyMap<GameId, number>, equipment: EquippedItem[]) => {
      const next = this.#variant(enemy, kills, best.style, levels, { ...best.gear, equipment });
      if (!next || next.total >= best.total) return false;
      best = next;
      return true;
    };
    const today = this.#scout.styles(enemy).find(({ style }) => style === start.style);
    const usual = new Map(
      [...this.#state.equipment, ...(today?.equipment ?? [])].map((entry) => [entry.slot, entry]),
    );
    for (let changed = true; changed; ) {
      changed = false;
      for (const { slot, item } of best.gear.equipment) {
        // Jiná zbraň nebo střelivo by znamenaly jiný styl, ty zkouší jednotlivé rozpočty.
        if (!item || slot === WEAPON || slot === AMMO || this.#owned.has(item)) continue;
        const before = usual.get(slot);
        const replaced = best.gear.equipment.flatMap((entry) => {
          if (entry.slot !== slot) return entry;
          return before && !before.occupiedByOtherSlot ? before : [];
        });
        if (attempt(best.levels, replaced)) changed = true;
      }
      for (const [skill, level] of best.levels) {
        // Od největší úlevy po nejmenší, takže stačí první úspěch.
        for (let lower = this.#level(skill); lower < level; ) {
          if (attempt(new Map([...best.levels, [skill, lower]]), best.gear.equipment)) {
            changed = true;
            break;
          }
          lower = Math.max(lower + 1, Math.ceil((lower + level) / 2));
        }
      }
    }
    return best;
  }

  /** Null, když to s touhle přípravou ještě nejde. */
  #variant(
    enemy: GameId,
    kills: number,
    style: GameId,
    wanted: ReadonlyMap<GameId, number>,
    gear: Variant["gear"],
  ): Variant | null {
    const levels = new Map(wanted);
    for (const { item } of gear.equipment) {
      const rules = item && this.#data.items.get(item)?.equipment;
      for (const requirement of rules ? rules.requirements : []) {
        if (requirement.type !== "level") continue;
        const { skill, level } = requirement;
        if (level > (levels.get(skill) ?? this.#level(skill))) levels.set(skill, level);
      }
    }
    const state = this.#dressed(levels, gear);
    const fight = estimateFight(state, this.#data, enemy, {
      other: this.#other,
      fights: TRIAL_FIGHTS,
    });
    if (!fight || !this.#isDoable(fight, kills)) return null;
    let total = (kills / fight.killsPerHour) * HOUR + this.#mealMs(fight, kills);
    for (const [skill, level] of levels) total += this.#training(skill, level);
    for (const { item } of gear.equipment) {
      if (item && !this.#owned.has(item)) total += this.#cost(item);
    }
    return Number.isFinite(total) ? { style, levels, gear, fight, total } : null;
  }

  /** Modlitby a opasek, pokud vystačí na všechny souboje. */
  #aidsFor(fight: FightEstimate, kills: number): Aids {
    const lasts = aidsLast(fight, fight, this.#data, aidStock(this.#state));
    const needed = (kills / fight.killsPerHour) * HOUR;
    const { prayers, toolbelt } = fight;
    return lasts >= needed ? { prayers, toolbelt } : lastingOnly(fight, this.#data);
  }

  #isDoable(fight: FightEstimate, kills: number): boolean {
    const { hardestHitTaken, player, opponent, killTimeMs, winnable } = fight;
    if (!winnable || killTimeMs > MAX_FIGHT_MS) return false;
    if (hardestHitTaken * HIT_RESERVE >= AUTO_EAT_THRESHOLD * player.maxHitpoints) return false;
    if (player.maxHitDealt < opponent.armour * ARMOUR_RESERVE) return false;
    return Number.isFinite(this.#mealMs(fight, kills));
  }

  /** Jak dlouho potrvá doplnit jídlo na všechny souboje. Nekonečno, když to nejde. */
  #mealMs(fight: FightEstimate, kills: number): number {
    const food = this.#food(fight);
    const needed = fight.damageTakenPerKill * kills * FOOD_RESERVE;
    if (needed <= 0) return 0;
    if (food && food.lastsForMs >= (needed / fight.damageTakenPerHour) * HOUR) return 0;
    return this.#supplier?.mealMs(needed) ?? Number.POSITIVE_INFINITY;
  }

  #food(fight: FightEstimate): IdleCheck["food"] {
    return this.#scout.food({ fight });
  }

  #result({ style, levels, gear, fight }: Variant, enemy: GameId): Preparation {
    const state = this.#dressed(levels, gear);
    const exact = estimateFight(state, this.#data, enemy, { other: this.#other }) ?? fight;
    const items = gear.equipment.flatMap(({ item, occupiedByOtherSlot }) => {
      // Kolik střeliva bude potřeba, počítá až spotřeba na souboje.
      return !item || occupiedByOtherSlot || this.#owned.has(item)
        ? []
        : [{ id: item, quantity: 1 }];
    });
    const foe = this.#data.enemies.get(enemy);
    const area = findArea(this.#data, enemy) ?? null;
    const matched = foe && matchFighters(state, this.#data, foe, area, this.#other);
    return {
      style,
      items,
      levels: [...levels]
        .filter(([skill, level]) => level > this.#level(skill))
        .map(([skill, level]) => ({ skill, level })),
      equipment: gear.equipment,
      fight: exact,
      food: this.#food(exact),
      uses: matched ? usesPerKill(matched, state, this.#data, exact.killTimeMs) : [],
    };
  }

  #level(skill: GameId): number {
    return this.#state.skills.find(({ id }) => id === skill)?.level ?? 1;
  }

  /** Čas na trénink v dnešním vybavení. Později to půjde spíš rychleji. */
  #training(skill: GameId, level: number): number {
    const known = this.#state.skills.find(({ id }) => id === skill);
    const missing = experienceForLevel(level) - (known?.experience ?? 0);
    if (level <= this.#level(skill) || missing <= 0) return 0;
    const rate = this.#rate(skill)?.skill ?? 0;
    return rate > 0 ? (missing / rate) * HOUR : Number.POSITIVE_INFINITY;
  }

  #rate(skill: GameId) {
    let rate = this.#rates.get(skill);
    if (rate === undefined) {
      const gear = bestFightFor(skill, this.#data, this.#scout);
      rate = gear && {
        skill: experienceIn(gear.fight, skill),
        hitpoints: experienceIn(gear.fight, HITPOINTS),
      };
      this.#rates.set(skill, rate);
    }
    return rate;
  }

  /** Levely, když se čas rozdělí mezi skilly, které styl používá. */
  #levelsAfter(style: GameId, budget: number): Map<GameId, number> {
    const skills = new Set(
      [...this.#data.combat.stances.values()]
        .filter((stance) => stance.style === style)
        .flatMap(({ experience }) => experience.map(({ skill }) => skill)),
    );
    skills.delete(HITPOINTS);
    return new Map(
      [...skills].map((skill) => {
        const known = this.#state.skills.find(({ id }) => id === skill);
        const gained = ((this.#rate(skill)?.skill ?? 0) * budget) / skills.size / HOUR;
        const level = levelForExperience((known?.experience ?? 0) + gained);
        return [skill, Math.max(level, this.#level(skill))];
      }),
    );
  }

  /** Hitpoints rostou samy s ostatními bojovými skilly. */
  #withLevels(levels: ReadonlyMap<GameId, number>): GameState {
    let gained = 0;
    for (const [skill, level] of levels) {
      gained += (this.#training(skill, level) / HOUR) * (this.#rate(skill)?.hitpoints ?? 0);
    }
    const skills = this.#state.skills.map((entry) => {
      if (entry.id === HITPOINTS && entry.level !== null) {
        const experience = entry.experience + gained;
        return {
          ...entry,
          experience,
          level: Math.max(entry.level, levelForExperience(experience)),
        };
      }
      const level = levels.get(entry.id);
      if (level === undefined || level <= (entry.level ?? 1)) return entry;
      return { ...entry, level, experience: experienceForLevel(level) };
    });
    return { ...this.#state, skills };
  }

  #dressed(levels: ReadonlyMap<GameId, number>, gear: Variant["gear"]): GameState {
    const weaponType = gear.equipment
      .map(({ item }) => item && this.#data.items.get(item)?.equipment?.weaponType)
      .find(Boolean);
    const stances = weaponType
      ? [
          ...this.#state.stances.filter((entry) => entry.weaponType !== weaponType),
          { weaponType, stance: gear.stance },
        ]
      : this.#state.stances;
    const { equipment, spell, aids } = gear;
    return { ...withAids(this.#withLevels(levels), aids), equipment, spell, stances };
  }

  /** Vybavení, které hráč nemá a appka ví, jak ho získat. */
  #items() {
    this.#pool ??= [...this.#data.items.values()].flatMap(({ id, equipment }) => {
      if (!equipment || this.#owned.has(id)) return [];
      const cost = this.#cost(id);
      return Number.isFinite(cost) ? [{ id, quantity: equipment.ammoType ? 1500 : 1, cost }] : [];
    });
    return this.#pool;
  }
}
