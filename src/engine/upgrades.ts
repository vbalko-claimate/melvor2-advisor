import type { GearAdvice, UpgradeAdvice, UpgradeReport } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData, Item } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { Acquirer } from "./acquisition.js";
import { collectOtherBonuses } from "./bonuses.js";
import { Scout } from "./enemies.js";
import { COMBAT, FISTS } from "./fighters.js";
import { bestGear, compareFights } from "./gear.js";
import { ownedQuantities } from "./owned.js";
import { checkRequirements, combineStatuses } from "./requirements.js";

/** Menší zlepšení se ztratí v nepřesnosti simulace. */
const MIN_GAIN = 0.01;
const MIN_SURVIVAL_GAIN = 0.03;
/** Kolik kusů střeliva se počítá, vystačí zhruba na hodinu boje. */
const AMMO_SUPPLY = 1500;
/** Aby kus na pár vteřin nepředběhl všechno ostatní. */
const MIN_EFFORT_MS = 10 * 60_000;

/** Najde kusy, které by proti nepříteli pomohly. Null u neznámého nepřítele. */
export function upgrades(
  state: GameState,
  data: GameData,
  enemy: GameId,
  scout = new Scout(state, data),
): UpgradeReport | null {
  if (!data.enemies.has(enemy)) return null;
  const other = collectOtherBonuses(state, data, COMBAT);
  const options = { effort: "quick", other } as const;
  const owned = ownedQuantities(state);
  const styles = bestGear(state, data, enemy, { other })?.styles ?? [];
  // Nový kus se zkouší jen k nejlepším sestavám, celé hledání by bylo příliš pomalé.
  const core = withOnly(state, data, styles);
  // Rychlé hledání může lepší sestavu minout, proto platí ta lepší z obou.
  const [before = null] = [...(bestGear(core, data, enemy, options)?.styles ?? []), ...styles].sort(
    compareFights,
  );

  const report: UpgradeReport = { enemy, upgrades: [], unreachable: [] };
  const acquirer = new Acquirer(state, data, scout);
  for (const item of data.items.values()) {
    if (owned.has(item.id) || !isUsable(item, state, data)) continue;
    const quantity = item.equipment?.ammoType ? AMMO_SUPPLY : 1;
    const bank = [...core.bank, { id: item.id, quantity, tab: 0 }];
    const tried = bestGear({ ...core, bank }, data, enemy, { ...options, wearing: item.id });
    const after = tried?.styles[0];
    if (!after?.equipment.some((worn) => worn.item === item.id)) continue;
    const { gain, survivalGain, helps } = compare(before, after);
    if (!helps) continue;
    const way = acquirer.acquire(item.id, quantity);
    if (!way) {
      report.unreachable.push({ item: item.id, gain, survivalGain });
      continue;
    }
    report.upgrades.push({
      item: item.id,
      quantity,
      type: item.equipment?.type ?? item.id,
      ...way,
      gain,
      survivalGain,
      style: after.style,
      safety: after.safety,
    });
  }
  const dangerous = !before || before.safety === "unsafe";
  const benefit = (entry: { gain: number; survivalGain: number }) =>
    dangerous ? entry.survivalGain + entry.gain / 100 : entry.gain;
  const score = (entry: UpgradeAdvice) =>
    entry.estimatedMs === null ? -1 : benefit(entry) / Math.max(entry.estimatedMs, MIN_EFFORT_MS);
  const byName = (a: { item: GameId }, b: { item: GameId }) => a.item.localeCompare(b.item);
  report.upgrades.sort((a, b) => score(b) - score(a) || benefit(b) - benefit(a) || byName(a, b));
  report.unreachable.sort((a, b) => benefit(b) - benefit(a) || byName(a, b));
  return report;
}

function isUsable({ id, equipment }: Item, state: GameState, data: GameData): boolean {
  if (!equipment || id === FISTS) return false;
  const results = checkRequirements(equipment.requirements, state, data);
  return combineStatuses(results.map(({ status }) => status)) === "met";
}

/** Stav, ve kterém z vybavení zbyly jen kusy z daných sestav. */
function withOnly(state: GameState, data: GameData, styles: GearAdvice[]): GameState {
  const owned = ownedQuantities(state);
  const kept = new Set(
    styles.flatMap(({ equipment }) =>
      equipment.flatMap(({ item, occupiedByOtherSlot }) =>
        item && !occupiedByOtherSlot ? [item] : [],
      ),
    ),
  );
  const pieces = [...kept].map((id) => ({ id, quantity: owned.get(id) ?? 1, tab: 0 }));
  const rest = state.bank.filter(({ id }) => !data.items.get(id)?.equipment);
  return { ...state, equipment: [], loadouts: [], bank: [...rest, ...pieces] };
}

/** U nebezpečného nepřítele rozhoduje přežití, u bezpečného rychlost. */
function compare(before: GearAdvice | null, after: GearAdvice) {
  const survivalGain = after.fight.survivalChance - (before?.fight.survivalChance ?? 0);
  const gain = before ? after.fight.killsPerHour / before.fight.killsPerHour - 1 : 0;
  const helps =
    !before || before.safety === "unsafe"
      ? survivalGain >= MIN_SURVIVAL_GAIN || (after.safety !== "unsafe" && survivalGain > 0)
      : gain >= MIN_GAIN && after.safety !== "unsafe";
  return { gain, survivalGain, helps };
}
