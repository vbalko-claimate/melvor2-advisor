import type { FightEstimate } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { AidSlot, FightUse, GameData, Requirement } from "../contracts/game-data.js";
import type { GameState, ToolbeltSlot } from "../contracts/game-state.js";
import { COMBAT } from "./bonuses.js";
import { checkRequirements, combineStatuses } from "./requirements.js";

const HOUR = 3_600_000;
/** Co dojde dřív, za zapínání nestojí. */
const MIN_AID_MS = HOUR;

/** Modlitby a věci v bojovém opasku. */
export type Aids = Pick<FightEstimate, "prayers" | "toolbelt">;

export const beltOf = (state: GameState): ToolbeltSlot[] =>
  state.toolbelts.find(({ skill }) => skill === COMBAT)?.slots ?? [];

export const aidsOf = (state: GameState): Aids => ({
  prayers: state.prayers,
  toolbelt: beltOf(state),
});

export function withAids(state: GameState, { prayers, toolbelt }: Aids): GameState {
  const toolbelts = state.toolbelts.map((entry) =>
    entry.skill === COMBAT ? { ...entry, slots: toolbelt } : entry,
  );
  return { ...state, prayers, toolbelts };
}

/** Jestli jsou zapnuté stejné modlitby a v opasku stejné věci. */
export const isSameAids = (a: Aids, b: Aids): boolean => keyOf(a) === keyOf(b);

const keyOf = ({ prayers, toolbelt }: Aids) =>
  JSON.stringify([[...prayers].sort(), toolbelt.map(({ slot, item }) => [slot, item])]);

/** Bez všeho, co se bojem spotřebuje. */
export const lastingOnly = ({ toolbelt }: Aids, data: GameData): Aids => ({
  prayers: [],
  toolbelt: toolbelt.map((entry) =>
    entry.item && data.items.get(entry.item)?.tool?.consumable
      ? { ...entry, item: null, quantity: 0 }
      : entry,
  ),
});

/** Kolik má hráč čeho, včetně kusů nasazených v opasku. */
export function aidStock(state: GameState): Map<GameId, number> {
  const stock = new Map<GameId, number>();
  const add = (id: GameId, quantity: number) => stock.set(id, (stock.get(id) ?? 0) + quantity);
  for (const { id, quantity } of [...state.bank, ...state.currencies]) add(id, quantity);
  // Kus, který se nespotřebuje, množství mít nemusí.
  for (const { item, quantity } of beltOf(state)) if (item) add(item, Math.max(1, quantity));
  return stock;
}

/** Na jak dlouho modlitby a opasek v tomhle souboji vystačí. Nekonečno, když nic neubývá. */
export function aidsLast(
  { prayers, toolbelt }: Aids,
  fight: Pick<FightEstimate, "killTimeMs" | "killsPerHour" | "player" | "opponent">,
  data: GameData,
  stock: ReadonlyMap<GameId, number>,
): number {
  const perHour = (uses: FightUse[] | null) =>
    (uses ?? []).reduce((sum, { per, chance }) => {
      const side = per === "ownAttack" ? fight.player : fight.opponent;
      const count = per === "fight" ? 1 : Math.max(1, fight.killTimeMs / side.attackIntervalMs);
      return sum + count * chance * fight.killsPerHour;
    }, 0);
  const spent = new Map<GameId, number>();
  const spend = (id: GameId, quantity: number) => {
    if (quantity > 0) spent.set(id, (spent.get(id) ?? 0) + quantity);
  };
  for (const id of prayers) {
    const prayer = data.prayers.get(id);
    if (prayer?.cost) spend(prayer.cost.id, prayer.cost.quantity * perHour(prayer.uses));
  }
  for (const { item } of toolbelt) {
    if (item) spend(item, perHour(data.items.get(item)?.tool?.uses ?? null));
  }
  return Math.min(
    Number.POSITIVE_INFINITY,
    ...[...spent].map(([id, hourly]) => ((stock.get(id) ?? 0) / hourly) * HOUR),
  );
}

/** Modlitby a věci do opasku, které hráč může použít. */
export class AidChoice {
  readonly #data: GameData;
  readonly #stock: ReadonlyMap<GameId, number>;
  readonly #prayers: { id: GameId; type: GameId }[];
  readonly #prayerSlots: AidSlot[];
  readonly #beltSlots: AidSlot[];
  readonly #tools: { id: GameId; type: GameId }[];

  constructor(state: GameState, data: GameData) {
    this.#data = data;
    const isMet = (requirements: Requirement[]) =>
      combineStatuses(checkRequirements(requirements, state, data).map(({ status }) => status)) ===
      "met";
    const isOpen = ({ requirements }: AidSlot) => isMet(requirements);
    this.#prayerSlots = data.combat.prayerSlots.filter(isOpen);
    const worn = beltOf(state);
    this.#beltSlots = data.combat.beltSlots.filter(
      (slot) => worn.some((entry) => entry.slot === slot.id) && isOpen(slot),
    );
    // Body ubývají každým soubojem. Zaokrouhlení drží výběr stejný, dokud se zásoba moc nezmění.
    const stock = aidStock(state);
    this.#stock = new Map([...stock].map(([id, quantity]) => [id, roundDown(quantity)]));
    const has = (id: GameId, quantity: number) => (this.#stock.get(id) ?? 0) >= quantity;
    this.#prayers = [...data.prayers.values()].filter(
      ({ cost, uses, requirements }) =>
        uses !== null && (!cost || has(cost.id, cost.quantity)) && isMet(requirements),
    );
    const types = new Set(this.#beltSlots.map(({ type }) => type));
    this.#tools = [...stock.keys()].flatMap((id) => {
      const tool = data.items.get(id)?.tool;
      if (!tool || tool.uses === null || !types.has(tool.type) || !has(id, 1)) return [];
      return isMet(tool.requirements) ? [{ id, type: tool.type }] : [];
    });
  }

  /** Všechno, na čem výběr závisí. */
  get key(): unknown[] {
    const costs = this.#prayers.flatMap(({ id }) => this.#data.prayers.get(id)?.cost?.id ?? []);
    const counted = [...new Set([...costs, ...this.#tools.map(({ id }) => id)])];
    return [
      this.#prayers.map(({ id }) => id),
      this.#prayerSlots.map(({ id }) => id),
      this.#beltSlots.map(({ id }) => id),
      counted.sort().map((id) => [id, this.#stock.get(id)]),
    ];
  }

  /** Vyřadí, co dojde moc brzy. */
  lasting(state: GameState, fight: FightEstimate): GameState {
    const isLasting = (aids: Aids) => aidsLast(aids, fight, this.#data, this.#stock) >= MIN_AID_MS;
    const { prayers, toolbelt } = aidsOf(state);
    const own: GameId[] = [];
    for (const id of prayers) {
      own.push(id);
      if (!isLasting({ prayers: own, toolbelt: [] })) own.pop();
    }
    const belt = toolbelt.map((entry) =>
      isLasting({ prayers: [], toolbelt: [entry] }) ? entry : { ...entry, item: null, quantity: 0 },
    );
    const aids = { prayers: own, toolbelt: belt };
    return isSameAids(aids, { prayers, toolbelt }) ? state : withAids(state, aids);
  }

  /** Stejný stav s jednou modlitbou nebo věcí v opasku jinak. */
  changes(state: GameState, fight: FightEstimate): GameState[] {
    const { prayers, toolbelt } = aidsOf(state);
    const typeOf = (id: GameId) => this.#data.prayers.get(id)?.type;
    const found: Aids[] = [];
    for (const { id, type } of this.#prayers) {
      if (prayers.includes(id)) continue;
      const room = this.#prayerSlots.filter((slot) => slot.type === type).length;
      if (room === 0) continue;
      const rivals = prayers.filter((own) => typeOf(own) === type);
      if (rivals.length < room) found.push({ prayers: [...prayers, id], toolbelt });
      else {
        for (const rival of rivals) {
          found.push({ prayers: prayers.map((own) => (own === rival ? id : own)), toolbelt });
        }
      }
    }
    for (const slot of this.#beltSlots) {
      for (const { id, type } of this.#tools) {
        if (type !== slot.type || toolbelt.some(({ item }) => item === id)) continue;
        const quantity = this.#stock.get(id) ?? 1;
        found.push({
          prayers,
          toolbelt: toolbelt.map((entry) =>
            entry.slot === slot.id ? { ...entry, item: id, quantity } : entry,
          ),
        });
      }
    }
    return found
      .filter((aids) => aidsLast(aids, fight, this.#data, this.#stock) >= MIN_AID_MS)
      .map((aids) => withAids(state, aids));
  }
}

/** Nechá jen první číslici: 3451 je 3000. */
function roundDown(quantity: number): number {
  if (quantity < 10) return quantity;
  const unit = 10 ** Math.floor(Math.log10(quantity));
  return Math.floor(quantity / unit) * unit;
}
