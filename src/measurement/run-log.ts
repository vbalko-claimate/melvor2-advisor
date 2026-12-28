import type { GameId, IsoDateTime } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";

/** Kolik skončených běhů si pamatovat. */
const MAX_CLOSED = 20;
/** Kratší běh nic neřekne o hraní bez dozoru. */
export const MIN_WATCHED_MS = 2 * 3_600_000;
const MIN_RAN_MS = 10 * 60_000;
/** Mezi savy, které jdou po sobě, hráč nic podstatného nestihne. */
const SHORT_GAP_MS = 5 * 60_000;
/** Kolik času mezery musí patřit akci, aby se jí mezera připsala. */
const MIN_SHARE = 0.95;

/** Co appka čekala na začátku běhu. */
export interface RunEstimate {
  perHour: { skill: GameId; value: number }[];
  /** Na jak dlouho měly vystačit zásoby. Null, když nic nespotřebovává nebo to appka neví. */
  lastsForMs: number | null;
}

/** Jedna akce, která běžela bez přerušení jinou akcí. */
export interface Run {
  entity: GameId;
  recipe: GameId | null;
  name: string;
  from: IsoDateTime;
  to: IsoDateTime;
  /** Kolik času opravdu běžela, podle počítadla hry. */
  ranMs: number;
  /** Kolik času od začátku zabralo něco jiného. */
  otherMs: number;
  gained: Record<GameId, number>;
  /** Null, dokud se nespočítá, nebo když výpočet neplatí. */
  estimate: RunEstimate | null;
}

interface Snapshot {
  savedAt: IsoDateTime;
  times: Record<GameId, number>;
  experience: Record<GameId, number>;
  equipment: Record<GameId, GameId>;
}

export interface RunHistory {
  open: Run | null;
  last: Snapshot | null;
  closed: Run[];
  /** Od kdy se nic neděje, i když hra dál ukládá. */
  idleSince: IsoDateTime | null;
}

export const emptyHistory = (): RunHistory => ({
  open: null,
  last: null,
  closed: [],
  idleSince: null,
});

/**
 * Sleduje, jak dlouho která akce běžela a co přinesla. Čas bere z počítadel hry, takže pozná
 * i postup při vypnuté hře nebo vypnuté appce, pokud appka viděla začátek.
 */
export class RunLog {
  readonly history: RunHistory;

  constructor(history: RunHistory = emptyHistory()) {
    this.history = history;
  }

  /** Vrátí běh, který tímhle savem začal nebo skončil, jinak null. */
  record(state: GameState): { started: Run | null; closed: Run | null } {
    const { open, last } = this.history;
    const now = snapshotOf(state);
    this.history.last = now;
    this.#trackIdle(last, now);
    if (!open || !last) return { started: this.#start(state), closed: null };

    const gap = Date.parse(now.savedAt) - Date.parse(last.savedAt);
    const own = timeOf(now, open.entity) - timeOf(last, open.entity);
    const total = sum(now.times) - sum(last.times);
    const wentBack = gap < 0 || own < 0 || total < 0;
    if (gap === 0 && !wentBack) return { started: null, closed: null };

    const { activeAction } = state;
    const isSame = activeAction?.entity === open.entity && activeAction.name === open.name;
    const isOtherRecipe = activeAction?.entity === open.entity && !isSame;
    const isRegeared = changedGear(last, now);
    // Po dlouhé mezeře nejde poznat, kdy hráč přešel na jinou akci stejného skillu.
    const belongs = !wentBack && !isOtherRecipe && (total === 0 || own / total >= MIN_SHARE);
    if (belongs) {
      open.to = now.savedAt;
      open.ranMs += own;
      open.otherMs += total - own;
      for (const [skill, value] of Object.entries(now.experience) as [GameId, number][]) {
        const gained = value - (last.experience[skill] ?? 0);
        if (gained > 0) open.gained[skill] = (open.gained[skill] ?? 0) + gained;
      }
      // Ani to, jestli celou mezeru proběhla v nové výbavě, nebo ve staré.
      if (isRegeared && gap > SHORT_GAP_MS) open.estimate = null;
      if ((isSame && !isRegeared) || !activeAction) return { started: null, closed: null };
    }
    const closed = this.#close(open);
    return { started: this.#start(state), closed };
  }

  /** Běžící i skončené běhy, které trvaly dost dlouho. Od nejnovějšího. */
  long(): { run: Run; isOpen: boolean }[] {
    const { open, closed } = this.history;
    return [
      ...(open && isLong(open) ? [{ run: open, isOpen: true }] : []),
      ...closed.map((run) => ({ run, isOpen: false })),
    ];
  }

  #trackIdle(last: Snapshot | null, now: Snapshot): void {
    if (!last) return;
    const isStill = sum(now.times) === sum(last.times) && now.savedAt >= last.savedAt;
    this.history.idleSince = isStill ? (this.history.idleSince ?? last.savedAt) : null;
  }

  #start({ activeAction, savedAt }: GameState): Run | null {
    this.history.open = activeAction && {
      ...activeAction,
      from: savedAt,
      to: savedAt,
      ranMs: 0,
      otherMs: 0,
      gained: {},
      estimate: null,
    };
    return this.history.open;
  }

  #close(run: Run): Run | null {
    if (!isLong(run)) return null;
    this.history.closed = [run, ...this.history.closed].slice(0, MAX_CLOSED);
    return run;
  }
}

const isLong = ({ from, to, ranMs }: Run): boolean =>
  ranMs >= MIN_RAN_MS && Date.parse(to) - Date.parse(from) >= MIN_WATCHED_MS;

function snapshotOf({ savedAt, statistics, skills, equipment }: GameState): Snapshot {
  return {
    savedAt,
    times: Object.fromEntries(statistics.map(({ skill, timeSpentMs }) => [skill, timeSpentMs])),
    experience: Object.fromEntries(skills.map(({ id, experience }) => [id, experience])),
    equipment: Object.fromEntries(
      equipment.flatMap(({ slot, item }) => (item ? [[slot, item]] : [])),
    ),
  };
}

const timeOf = ({ times }: Snapshot, entity: GameId): number => times[entity] ?? 0;
const sum = (values: Record<GameId, number>): number =>
  Object.values(values).reduce((total, value) => total + value, 0);

/** Slot, který se jen vyprázdnil, nejspíš spotřeboval střelivo. To běh nepřeruší. */
const changedGear = (from: Snapshot, to: Snapshot): boolean =>
  (Object.entries(to.equipment) as [GameId, GameId][]).some(
    ([slot, item]) => from.equipment[slot] !== item,
  );
