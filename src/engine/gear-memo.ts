import type { GearReport } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData, Requirement } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { AidChoice, beltOf } from "./aids.js";
import type { BonusPool } from "./bonuses.js";
import { COMBAT } from "./fighters.js";
import { bestGear, type GearOptions } from "./gear.js";
import { ownedQuantities } from "./owned.js";
import { checkRequirements, combineStatuses } from "./requirements.js";

/** Nepřátel jsou desítky a příprava zkouší desítky sestav na každého zvlášť. */
const LIMIT = 1500;

type Options = GearOptions & { other: BonusPool; effort: "quick" };

/** Výsledky od nejdéle nepoužitého. */
const known = new Map<string, GearReport | null>();
const numbers = new WeakMap<object, number>();
let lastNumber = 0;

/** Stejná herní data mají stejné číslo, jiná nikdy. */
function numberOf(object: object): number {
  const number = numbers.get(object) ?? ++lastNumber;
  numbers.set(object, number);
  return number;
}

/**
 * Rychlé hledání sestavy, které si výsledek pamatuje, dokud se nezmění něco, na čem souboj
 * závisí. Vytěžená ruda ani level Craftingu tak hledání znovu nespustí.
 */
export function recallGear(
  state: GameState,
  data: GameData,
  enemyId: GameId,
  options: Options,
): GearReport | null {
  const key = keyOf(state, data, enemyId, options);
  const report = known.get(key);
  return store(key, report === undefined ? bestGear(state, data, enemyId, options) : report);
}

export const isRecalled = (...[state, data, enemyId, options]: Parameters<typeof recallGear>) =>
  known.has(keyOf(state, data, enemyId, options));

/** Uloží, co spočítalo jiné vlákno. */
export function rememberGear(
  state: GameState,
  data: GameData,
  enemyId: GameId,
  options: Options,
  report: GearReport | null,
): void {
  store(keyOf(state, data, enemyId, options), report);
}

function keyOf(
  state: GameState,
  data: GameData,
  enemyId: GameId,
  { tolerance = 0, only, stance, other }: Options,
): string {
  const enemy = data.enemies.get(enemyId);
  const sources = [enemy ?? data.enemies, data.items, data.combat, data.setBonuses].map(numberOf);
  return JSON.stringify([sources, tolerance, only, stance, fightingState(state, data, other)]);
}

function store(key: string, report: GearReport | null): GearReport | null {
  // Smazání a vložení posune záznam mezi naposledy použité.
  known.delete(key);
  known.set(key, report);
  const [oldest] = known.keys();
  if (known.size > LIMIT && oldest !== undefined) known.delete(oldest);
  return report;
}

const fingerprints = new WeakMap<GameState, { other: BonusPool; text: string }>();

/** Všechno ze stavu, co může změnit výběr sestavy nebo výsledek souboje. */
export function fightingState(state: GameState, data: GameData, other: BonusPool): string {
  const cached = fingerprints.get(state);
  if (cached?.other === other) return cached.text;
  const isMet = (requirements: readonly Requirement[]) =>
    combineStatuses(checkRequirements(requirements, state, data).map(({ status }) => status)) ===
    "met";
  const owned = ownedQuantities(state);
  const gear = [...owned].flatMap(([id, quantity]) => {
    const equipment = quantity > 0 ? data.items.get(id)?.equipment : null;
    if (!equipment || !isMet(equipment.requirements)) return [];
    // Na počtu záleží jen u toho, co se v boji spotřebuje.
    return [equipment.ammoType ? `${id} ${quantity}` : id];
  });
  const scaling = levelBonuses(data);
  const spells = [...data.combat.spells.values()];
  const runes = new Set(spells.flatMap((spell) => spell.runes.map(({ id }) => id)));
  const isRelevant = ({ modifier: { target } }: BonusPool["active"][number]) =>
    !target || target.entity === COMBAT || !data.recipes.has(target.entity);
  const text = JSON.stringify([
    // Level výrobního skillu mění jen to, co hráč smí nosit, a to už je v seznamu výš.
    state.skills.flatMap(({ id, level }) =>
      !data.recipes.has(id) || scaling.has(id) ? [[id, level]] : [],
    ),
    gear.sort(),
    [...runes].map((id) => owned.get(id) ?? 0),
    spells.map(({ requirements }) => isMet(requirements)),
    state.equipment,
    state.prayers,
    beltOf(state).map(({ slot, item }) => [slot, item]),
    new AidChoice(state, data).key,
    state.slayerTasks.map(({ enemy }) => enemy),
    state.stances,
    state.spell,
    { ...other, active: other.active.filter(isRelevant) },
  ]);
  fingerprints.set(state, { other, text });
  return text;
}

const scalingSkills = new WeakMap<GameData["items"], ReadonlySet<GameId>>();

/** Skilly, podle jejichž levelu roste bonus nějakého vybavení. */
function levelBonuses({ items, setBonuses }: GameData): ReadonlySet<GameId> {
  let skills = scalingSkills.get(items);
  if (!skills) {
    const bonuses = [
      ...[...items.values()].flatMap(({ equipment }) => equipment?.bonuses ?? []),
      ...setBonuses.flatMap(({ tiers }) => tiers.map((tier) => tier.bonuses)),
    ];
    skills = new Set(
      bonuses.flatMap(({ modifiers }) => modifiers.flatMap(({ perLevelOf }) => perLevelOf ?? [])),
    );
    scalingSkills.set(items, skills);
  }
  return skills;
}
