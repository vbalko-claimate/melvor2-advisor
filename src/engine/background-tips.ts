import type { Chore, PassiveOption } from "../contracts/advice.js";
import type { GameId, Quantity } from "../contracts/common.js";
import type { Enclosure, GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { Acquirer } from "./acquisition.js";
import { itemName, plainName } from "./names.js";
import { count, formatted } from "./numbers.js";
import { ownedQuantities } from "./owned.js";
import { FARMING, GOLD, passiveAdvice, RANCHING } from "./passive.js";
import { checkRequirements, combineStatuses } from "./requirements.js";

const HOUR = 3_600_000;
/** Menší přínos vůči tomu, co už běží, za peníze nestojí. */
const MIN_SHARE = 0.05;
/** O kolik musí být plodina lepší, aby stálo za to ji vyměnit. */
const MIN_BETTER = 1.1;
/** Na jak dlouho musí být v bance krmení, aby šlo zvíře doporučit. */
const FEED_HOURS = 24;

interface TipOptions {
  /** Čas v ms. Úroda mohla od uložení hry dozrát. */
  now: number;
  visitMs?: number | null;
}

/** Co udělat na farmě a v ohradách. Nejdřív to, co jde hned, potom podle přínosu. */
export function backgroundTips(
  state: GameState,
  data: GameData,
  skill: GameId,
  options: TipOptions,
): Chore[] {
  const tips =
    skill === FARMING
      ? farmingTips(state, data, options)
      : skill === RANCHING
        ? ranchingTips(state, data)
        : [];
  const rank = ({ kind, isReady }: Chore) => (kind === "harvest" ? 0 : isReady ? 1 : 2);
  return tips.sort((a, b) => rank(a) - rank(b) || (b.xpPerHour ?? 0) - (a.xpPerHour ?? 0));
}

function farmingTips(state: GameState, data: GameData, { now, visitMs }: TipOptions): Chore[] {
  const advice = passiveAdvice(state, data, FARMING, visitMs ?? null);
  if (!advice) return [];
  const { crops, plots } = data.farming;
  const stock = new Stock(state, data);
  const isRipe = ({ plot }: { plot: GameId }) => {
    const place = advice.running.find(({ id }) => id === plot);
    return (
      place?.status === "ready" ||
      (place?.status === "growing" && !!place.readyAt && Date.parse(place.readyAt) <= now)
    );
  };
  const nameOf = (plot: GameId) => plots.get(plot)?.name ?? plainName(plot);
  const ripe = state.farmPlots.filter(isRipe);
  const seedsOf = ({ id }: PassiveOption) => crops.get(id)?.recipe.ingredients ?? [];
  const tips: Chore[] = [];

  if (ripe.length > 0) {
    const what = ripe.map(({ plot, crop }) => {
      const name = crop && crops.get(crop)?.recipe.name;
      return name ? `${nameOf(plot)}: ${name}` : nameOf(plot);
    });
    tips.push({
      kind: "harvest",
      skill: FARMING,
      text: `Skliď ${count(ripe.length, "záhon", "záhony", "záhonů")}`,
      detail: `${what.join(", ")}.`,
      isReady: true,
      xpPerHour: null,
    });
  }

  for (const { id, name, options } of advice.groups) {
    const own = state.farmPlots.filter(({ plot }) => plots.get(plot)?.category === id);
    const empty = own.filter(({ status }) => status === "empty");
    // Možnosti už jsou seřazené od nejvýhodnější.
    const open = options.filter(({ availability }) => availability === "met");
    const sowable = open.find((option) => stock.has(seedsOf(option)));
    const found = open.flatMap((option) => {
      const text = stock.whereToGet(seedsOf(option));
      return text ? [{ option, text }] : [];
    })[0];

    if (empty.length > 0) {
      const sowings = sowable ? stock.times(seedsOf(sowable)) : 0;
      const gain = (sowable ?? found?.option)?.xpPerHour.result ?? 0;
      tips.push({
        kind: "sow",
        skill: FARMING,
        text: `Osaď ${count(empty.length, "prázdný záhon", "prázdné záhony", "prázdných záhonů")}: ${name}`,
        detail: sowable
          ? `Z toho, na co máš suroviny, dá nejvíc XP ${sowable.name}: ${xp(sowable.xpPerHour.result)} na záhon. Vystačí na ${count(sowings, "osetí", "osetí", "osetí")}.`
          : found
            ? `Na žádnou odemčenou plodinu teď nemáš suroviny. Nejvíc XP dá ${found.option.name}: ${xp(found.option.xpPerHour.result)} na záhon. ${found.text}`
            : "Na žádnou odemčenou plodinu teď nemáš suroviny.",
        isReady: true,
        xpPerHour: gain * empty.length,
      });
    }

    const worth = (gain: number) => gain >= advice.runningXpPerHour * MIN_SHARE;
    if (sowable) {
      const best = sowable.xpPerHour.result;
      const worse = own.flatMap(({ plot, crop, status }) => {
        const current = status === "empty" ? null : options.find((option) => option.id === crop);
        return current && worth(best) && best > current.xpPerHour.result * MIN_BETTER
          ? [{ plot, current }]
          : [];
      });
      // Semínka na prázdné záhony mají přednost.
      const spare = stock.times(seedsOf(sowable)) - empty.length;
      const swaps = worse.slice(0, Math.max(0, spare));
      if (swaps.length > 0) {
        const old = [...new Set(swaps.map(({ current }) => current.name))].join(", ");
        tips.push({
          kind: "sow",
          skill: FARMING,
          text: `Po sklizni osaď ${sowable.name}: ${swaps.map(({ plot }) => nameOf(plot)).join(", ")}`,
          detail: `Dá ${xp(best)} na záhon, teď tam roste ${old}. Suroviny na to máš.`,
          isReady: swaps.some(isRipe),
          xpPerHour: swaps.reduce((sum, { current }) => sum + best - current.xpPerHour.result, 0),
        });
      }
    }

    const next = [...plots.values()].find(
      (plot) => plot.category === id && !state.farmPlots.some((entry) => entry.plot === plot.id),
    );
    const planted = sowable ?? found?.option;
    // Další záhon nemá smysl, dokud nějaký leží ladem.
    if (next && planted && empty.length === 0 && worth(planted.xpPerHour.result)) {
      if (isOpen(next.requirements, state, data)) {
        const seeds = sowable ? "Suroviny na to máš." : (found?.text ?? "");
        tips.push({
          kind: "plot",
          skill: FARMING,
          text: `Kup záhon ${next.name}`,
          detail: `${stock.priceText(next.price)} Nejvíc na něm dá ${planted.name}: ${xp(planted.xpPerHour.result)}. ${seeds}`,
          isReady: stock.has(next.price),
          xpPerHour: planted.xpPerHour.result,
        });
      }
    }

    const locked = options.flatMap((option) => {
      const missing = option.requirements.filter(({ status }) => status !== "met");
      const need = missing.length === 1 ? missing[0]?.requirement : undefined;
      if (need?.type !== "level" || need.skill !== FARMING) return [];
      const gain = option.xpPerHour.result;
      const isBetter = gain > (open[0]?.xpPerHour.result ?? 0) && worth(gain);
      return isBetter && stock.has(seedsOf(option)) ? [{ option, level: need.level }] : [];
    });
    const [nearest] = locked.sort((a, b) => a.level - b.level);
    if (nearest && own.length > 0) {
      tips.push({
        kind: "sow",
        skill: FARMING,
        text: `Od levelu ${nearest.level} můžeš sázet ${nearest.option.name}`,
        detail: `Dá ${xp(nearest.option.xpPerHour.result)} na záhon. Suroviny už máš, vystačí na ${count(stock.times(seedsOf(nearest.option)), "osetí", "osetí", "osetí")}.`,
        isReady: false,
        xpPerHour: nearest.option.xpPerHour.result,
      });
    }
  }
  return tips;
}

function ranchingTips(state: GameState, data: GameData): Chore[] {
  const advice = passiveAdvice(state, data, RANCHING);
  if (!advice) return [];
  const { enclosures, lands } = data.ranching;
  const stock = new Stock(state, data);
  const options = advice.groups.flatMap((group) => group.options);
  /** Nejlepší zvíře do ohrady, které hráč uživí. */
  const bestFor = (pen: Enclosure, heads = pen.limit) =>
    options
      .filter(
        ({ id, availability, costs }) =>
          availability === "met" &&
          pen.animals.includes(id) &&
          stock.has(times(costs, heads * FEED_HOURS)),
      )
      .sort((a, b) => b.xpPerHour.result - a.xpPerHour.result)[0];
  const byId = new Map(enclosures.map((pen) => [pen.id, pen]));
  const nameOf = (land: GameId) => lands.get(land)?.name ?? plainName(land);
  const tips: Chore[] = [];

  const pens = (): PenPlan[] => {
    const later = new Set(enclosures.map(({ next }) => next));
    return enclosures
      .filter(({ id }) => !later.has(id))
      .flatMap((first) => {
        const plan = buildPlan(first, byId, state, data, stock);
        const animal = plan && bestFor(plan.pen);
        return animal ? [{ ...plan, animal, gain: plan.pen.limit * animal.xpPerHour.result }] : [];
      })
      .sort((a, b) => Number(b.isPaid) - Number(a.isPaid) || b.gain - a.gain);
  };
  const penText = ({ pen, steps, price, animal, gain, isPaid }: PenPlan) => {
    const cost =
      steps > 1 ? `Všechny stupně dohromady: ${stock.list(price)}.` : `${stock.list(price)}.`;
    const material = isPaid ? "Materiál máš." : stock.missingText(price);
    const herd = times(animal.price, pen.limit);
    return `${cost} ${material} Nejvíc XP dá ${pen.limit}× ${animal.name}: ${xp(gain)}. Zvířata stojí ${stock.list(herd)}.`;
  };

  const vacant = state.ranchLands.filter(({ enclosure }) => !enclosure);
  const [best] = vacant.length > 0 || lands.size > 0 ? pens() : [];
  if (vacant.length > 0 && best) {
    tips.push({
      kind: "pen",
      skill: RANCHING,
      text: `Postav ${best.pen.name} na prázdném pozemku ${vacant.map(({ land }) => nameOf(land)).join(", ")}`,
      detail: penText(best),
      isReady: best.isPaid && stock.has(best.animal.price),
      xpPerHour: best.gain,
    });
  }

  for (const { land, enclosure, animals } of state.ranchLands) {
    const pen = enclosure && byId.get(enclosure);
    if (!pen) continue;
    const free = pen.limit - animals.length;
    const animal = bestFor(pen, Math.max(1, free));
    if (free > 0 && animal) {
      const herd = times(animal.price, free);
      const gain = free * animal.xpPerHour.result;
      tips.push({
        kind: "animal",
        skill: RANCHING,
        text: `Kup ${free}× ${animal.name} na pozemek ${nameOf(land)}`,
        detail: `V ohradě ${pen.name} je volno. Dá to ${xp(gain)}. ${stock.priceText(herd)}`,
        isReady: stock.has(animal.price),
        xpPerHour: gain,
      });
    }
    const next = pen.next && byId.get(pen.next);
    if (!next || !isOpen(next.requirements, state, data)) continue;
    const added = bestFor(next, next.limit - pen.limit);
    if (!added) continue;
    const more = next.limit - pen.limit;
    const gain = more * added.xpPerHour.result;
    const isPaid = stock.has(next.price);
    tips.push({
      kind: "pen",
      skill: RANCHING,
      text: `Vylepši ohradu na pozemku ${nameOf(land)} na ${next.name}`,
      detail: `Stojí ${stock.list(next.price)}. ${isPaid ? "Materiál máš." : stock.missingText(next.price)} Vejde se o ${more} víc, s ${more}× ${added.name} to dá ${xp(gain)} navíc.`,
      isReady: isPaid,
      xpPerHour: gain,
    });
  }

  const land = [...lands.values()].find(
    ({ id }) => !state.ranchLands.some((entry) => entry.land === id),
  );
  // Další pozemek nemá smysl, dokud nějaký leží ladem.
  if (land && vacant.length === 0 && best && isOpen(land.requirements, state, data)) {
    tips.push({
      kind: "plot",
      skill: RANCHING,
      text: `Kup pozemek ${land.name}`,
      detail: `${stock.priceText(land.price)} Vešla by se na něj ${best.pen.name} s ${best.pen.limit}× ${best.animal.name}, dá to ${xp(best.gain)}.`,
      isReady: stock.has(land.price),
      xpPerHour: best.gain,
    });
  }
  return tips;
}

interface PenPlan {
  pen: Enclosure;
  /** Kolik stupňů se musí postavit. */
  steps: number;
  price: Quantity[];
  /** Na celou stavbu je v bance materiál. */
  isPaid: boolean;
  animal: PassiveOption;
  gain: number;
}

/**
 * Nejvyšší stupeň, na který je materiál. Když není ani na první, vrátí ten.
 * Ohrady na sebe ve hře navazují, proto se cena stupňů sčítá.
 */
function buildPlan(
  first: Enclosure,
  byId: ReadonlyMap<GameId, Enclosure>,
  state: GameState,
  data: GameData,
  stock: Stock,
): Omit<PenPlan, "animal" | "gain"> | null {
  if (!isOpen(first.requirements, state, data)) return null;
  let plan = { pen: first, steps: 1, price: first.price, isPaid: stock.has(first.price) };
  for (let pen = first; plan.isPaid; ) {
    const next = pen.next && byId.get(pen.next);
    if (!next || !isOpen(next.requirements, state, data)) break;
    const price = added(plan.price, next.price);
    if (!stock.has(price)) break;
    plan = { pen: next, steps: plan.steps + 1, price, isPaid: true };
    pen = next;
  }
  return plan;
}

/** Banka i s penězi. Každý návrh s ní počítá zvlášť. */
class Stock {
  readonly #data: GameData;
  readonly #owned: Map<GameId, number>;
  readonly #acquirer: Acquirer;

  constructor(state: GameState, data: GameData) {
    this.#data = data;
    this.#owned = ownedQuantities(state);
    for (const { id, quantity } of state.currencies) this.#owned.set(id, quantity);
    // Souboje by výpočet zdržely, osivo se bez nich obejde.
    this.#acquirer = new Acquirer(state, data, {
      locked: () => "bez soubojů",
      gear: () => null,
      loot: () => [],
    });
  }

  has(costs: readonly Quantity[]): boolean {
    return costs.every(({ id, quantity }) => (this.#owned.get(id) ?? 0) >= quantity);
  }

  /** Kolikrát cenu zaplatí. */
  times(costs: readonly Quantity[]): number {
    const counts = costs.map(({ id, quantity }) => (this.#owned.get(id) ?? 0) / quantity);
    return counts.length > 0 ? Math.floor(Math.min(...counts)) : 0;
  }

  list(costs: readonly Quantity[]): string {
    return costs.map((cost) => this.#amount(cost)).join(" a ");
  }

  missingText(costs: readonly Quantity[]): string {
    const missing = costs.flatMap(({ id, quantity }) => {
      const left = Math.ceil(quantity - (this.#owned.get(id) ?? 0));
      return left > 0 ? [{ id, quantity: left }] : [];
    });
    return missing.length > 0 ? `Chybí ti ${this.list(missing)}.` : "";
  }

  priceText(costs: readonly Quantity[]): string {
    return `Stojí ${this.list(costs)}. ${this.has(costs) ? "Máš na to." : this.missingText(costs)}`;
  }

  /** Kde sehnat, co na osetí chybí. Null, když to teď bez soubojů nejde. */
  whereToGet(costs: readonly Quantity[]): string | null {
    const texts = costs
      .filter((cost) => !this.has([cost]))
      .map(({ id, quantity }) => {
        const found = this.#acquirer.acquire(id, quantity);
        if (!found || found.estimatedMs === null) return null;
        const { source, estimatedMs } = found;
        const name = itemName(id, this.#data);
        const time = `asi za ${duration(estimatedMs)}`;
        if (source.type === "shop") {
          const offer = this.#data.offers.find(
            (entry) => entry.type === "shop" && entry.id === source.id,
          );
          const price = offer ? ` za ${this.list(offer.costs)}` : "";
          return `${name} koupíš v obchodě${price}.`;
        }
        const recipe = source.skill && this.#data.recipes.get(source.skill)?.get(source.id);
        const place = recipe ? `${recipe.name} (${plainName(recipe.skill)})` : plainName(source.id);
        return `${name} získáš tady: ${place}, na jedno osetí ${time}.`;
      });
    return texts.includes(null) ? null : texts.join(" ");
  }

  #amount({ id, quantity }: Quantity): string {
    return id === GOLD
      ? `${formatted(quantity)} GP`
      : `${formatted(quantity)}× ${itemName(id, this.#data)}`;
  }
}

const isOpen = (
  requirements: Enclosure["requirements"],
  state: GameState,
  data: GameData,
): boolean =>
  combineStatuses(checkRequirements(requirements, state, data).map(({ status }) => status)) ===
  "met";

const times = (costs: readonly Quantity[], by: number): Quantity[] =>
  costs.map(({ id, quantity }) => ({ id, quantity: quantity * by }));

function added(a: readonly Quantity[], b: readonly Quantity[]): Quantity[] {
  const sum = new Map(a.map(({ id, quantity }) => [id, quantity]));
  for (const { id, quantity } of b) sum.set(id, (sum.get(id) ?? 0) + quantity);
  return [...sum].map(([id, quantity]) => ({ id, quantity }));
}

const xp = (value: number): string => `${formatted(value)} XP za hodinu`;

function duration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(ms / HOUR + 1e-9)} h${rest > 0 ? ` ${rest} min` : ""}`;
}
