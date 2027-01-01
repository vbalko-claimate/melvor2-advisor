import type { GearAdvice } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { EquippedItem, GameState } from "../contracts/game-state.js";
import { experienceForLevel } from "../save-reader/experience.js";
import { Acquirer } from "./acquisition.js";
import type { Scout } from "./enemies.js";
import { bestFightFor, experienceIn, trainingFights } from "./fight-options.js";
import { FISTS } from "./fighters.js";
import { plainName } from "./names.js";
import { ownedQuantities } from "./owned.js";
import { type Report, silent } from "./progress.js";
import { checkRequirements, combineStatuses } from "./requirements.js";

const HOUR = 3_600_000;
const WEAPON = "MelvorBase:Weapon" as GameId;
/** S kolika nepřáteli se nové kusy zkouší. */
const ENEMY_LIMIT = 8;
/** U kolika z nich se hledá, které kusy jsou zbytečné. */
const TRIM_LIMIT = 3;
/** Jak dlouho smí trvat výroba jednoho kusu, jako podíl doby tréninku. */
const SHARES = [1, 1 / 4, 1 / 16];
/** Když dnes trénovat nejde, není s čím čas výroby srovnat. */
const LONGEST_MS = 16 * HOUR;
/** Menší úspora se ztratí v nepřesnosti odhadu a za převlékání nestojí. */
const MIN_SAVED_MS = 5 * 60_000;
const MIN_SAVED_SHARE = 0.05;

/** Vybavení, které se kvůli tréninku vyplatí nejdřív sehnat. */
export interface Outfit {
  gear: GearAdvice;
  items: GameId[];
  /** Odhad na sehnání všech kusů. */
  itemsMs: number;
  /** Samotný trénink v nové sestavě. */
  ms: number;
  /** Stejný trénink v tom, co už hráč má. Null, když to nejde. */
  todayMs: number | null;
}

/** Hledá k tréninku bojového skillu vybavení, které hráč nemá, ale může si ho vyrobit. */
export class Outfitter {
  readonly #state: GameState;
  readonly #data: GameData;
  readonly #scout: Scout;
  readonly #acquirer: Acquirer;
  readonly #avoid: readonly GameId[];
  readonly #report: Report;
  readonly #owned: ReadonlyMap<GameId, number>;
  readonly #found = new Map<string, Outfit[]>();
  #pool: { id: GameId; cost: number }[] | null = null;

  constructor(
    state: GameState,
    data: GameData,
    scout: Scout,
    avoid: readonly GameId[] = [],
    report: Report = silent,
  ) {
    this.#state = state;
    this.#data = data;
    this.#scout = scout;
    this.#acquirer = new Acquirer(state, data, scout);
    this.#avoid = avoid;
    this.#report = report;
    this.#owned = ownedQuantities(state);
  }

  /** Sestavy, se kterými bude trénink i s výrobou dřív hotový, od nejrychlejší. */
  outfits(skill: GameId, level: number): Outfit[] {
    const key = `${skill} ${level}`;
    let found = this.#found.get(key);
    if (!found) {
      found = this.#search(skill, level);
      this.#found.set(key, found);
    }
    return found;
  }

  #search(skill: GameId, level: number): Outfit[] {
    const known = this.#state.skills.find(({ id }) => id === skill);
    const missing = experienceForLevel(level) - (known?.experience ?? 0);
    if (missing <= 0) return [];
    const timeOf = (gear: GearAdvice) => (missing / experienceIn(gear.fight, skill)) * HOUR;
    const today = bestFightFor(skill, this.#data, this.#scout, this.#avoid);
    const todayMs = today && timeOf(today);
    const limit = Math.min(
      LONGEST_MS,
      todayMs === null ? LONGEST_MS : todayMs - Math.max(MIN_SAVED_MS, todayMs * MIN_SAVED_SHARE),
    );
    if (limit <= 0) return [];

    const fights = trainingFights(skill, this.#data, this.#scout, this.#avoid).slice(
      0,
      ENEMY_LIMIT,
    );
    if (fights.length === 0) return [];
    this.#report(`${plainName(skill)}: zkouším vybavení, které si můžeš vyrobit.`);
    const pools = SHARES.map((share) => this.#items().filter(({ cost }) => cost <= limit * share));
    const outfits = new Map<string, Outfit>();
    for (const [index, pool] of pools.entries()) {
      if (pool.length === 0 || pool.length === pools[index - 1]?.length) continue;
      const scout = this.#scout.owning(pool.map(({ id }) => id));
      const rated = fights
        .flatMap(({ gear: { fight }, stance }) => scout.posed(fight.enemy, stance) ?? [])
        .filter((gear) => experienceIn(gear.fight, skill) > 0 && scout.risks(gear).length === 0)
        .sort((a, b) => timeOf(a) - timeOf(b))
        .slice(0, TRIM_LIMIT);
      for (const gear of rated) {
        const outfit = this.#trim(gear, scout, timeOf, todayMs);
        const items = outfit.items.toSorted();
        if (items.length === 0 || outfit.itemsMs + outfit.ms > limit) continue;
        outfits.set(`${gear.fight.enemy} ${items.join(" ")}`, outfit);
      }
    }
    const total = ({ itemsMs, ms }: Outfit) => itemsMs + ms;
    return [...outfits.values()].sort((a, b) => total(a) - total(b)).slice(0, TRIM_LIMIT);
  }

  /** Vynechá kusy, jejichž výroba trvá déle, než kolik času ušetří. */
  #trim(
    start: GearAdvice,
    scout: Scout,
    timeOf: (gear: GearAdvice) => number,
    todayMs: number | null,
  ): Outfit {
    const outfit = (gear: GearAdvice): Outfit => {
      const items = this.#missing(gear.equipment);
      const itemsMs = this.#items().reduce(
        (sum, { id, cost }) => sum + (items.includes(id) ? cost : 0),
        0,
      );
      return { gear, items, itemsMs, ms: timeOf(gear), todayMs };
    };
    const { enemy, player } = start.fight;
    const usual = this.#scout.posed(enemy, player.stance) ?? this.#scout.gear(enemy);
    let best = outfit(start);
    for (let changed = true; changed; ) {
      changed = false;
      for (const { slot, item } of best.gear.equipment) {
        // Jiná zbraň by mohla postoj neumět, levnější zbraně zkouší menší limity.
        if (!item || slot === WEAPON || this.#owned.has(item)) continue;
        const before = usual?.equipment.find((entry) => entry.slot === slot);
        const equipment = best.gear.equipment.flatMap((entry) => {
          if (entry.slot !== slot) return entry;
          return before && !before.occupiedByOtherSlot ? before : [];
        });
        const gear = scout.wearing(best.gear, equipment);
        if (!gear || scout.risks(gear).length > 0) continue;
        const next = outfit(gear);
        if (next.itemsMs + next.ms >= best.itemsMs + best.ms) continue;
        best = next;
        changed = true;
        break;
      }
    }
    return best;
  }

  #missing(equipment: readonly EquippedItem[]): GameId[] {
    const items = equipment.flatMap(({ item, occupiedByOtherSlot }) =>
      item && !occupiedByOtherSlot && !this.#owned.has(item) ? [item] : [],
    );
    return [...new Set(items)];
  }

  /** Kusy, které jde vyrobit nebo koupit hned a hráč je smí nosit. Střelivo ne, to se spotřebuje. */
  #items() {
    if (this.#pool) return this.#pool;
    const made = new Set(
      [...this.#data.recipes.values()].flatMap((recipes) =>
        [...recipes.values()].flatMap(({ ingredients, products }) =>
          ingredients.length > 0
            ? products.flatMap(({ item, group }) => (group === "main" ? [item] : []))
            : [],
        ),
      ),
    );
    for (const { items } of this.#data.offers) for (const { id } of items) made.add(id);
    this.#pool = [...made].flatMap((id) => {
      const equipment = this.#data.items.get(id)?.equipment;
      if (!equipment || equipment.ammoType || id === FISTS || this.#owned.has(id)) return [];
      const results = checkRequirements(equipment.requirements, this.#state, this.#data);
      if (combineStatuses(results.map(({ status }) => status)) !== "met") return [];
      const cost = this.#acquirer.acquire(id, 1)?.estimatedMs;
      return cost == null ? [] : [{ id, cost }];
    });
    return this.#pool;
  }
}
