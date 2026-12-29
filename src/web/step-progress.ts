import type { GoalStep, StepSource } from "../contracts/advice.js";

export interface StepProgress {
  /** Celá procenta od začátku kroku. Null u kroku, který je buď hotový, nebo ne. */
  percent: number | null;
  /** Null, když se čas nedá odhadnout. */
  leftMs: number | null;
  /** Kolik už je hotovo a kolik je potřeba. Null u tréninku a kroků bez průběhu. */
  count: { value: number; target: number } | null;
}

/** XP na začátku tréninků podle ID kroku. */
export type Starts = Readonly<Record<string, number>>;

/** Kde je krok podle posledního uložení hry, i když se plán ještě nepřepočítal. */
export function progressOf(
  { id, measure, estimatedMs, done }: GoalStep,
  amountOf: (source: StepSource) => number,
  starts: Starts,
): StepProgress {
  if (done) return { percent: 100, leftMs: 0, count: null };
  // Jeden kus nebo jedno splnění průběh nemá.
  if (!measure || measure.target <= 1) return { percent: null, leftMs: estimatedMs, count: null };
  const { source, target } = measure;
  const isTraining = source.type === "experience";
  const current = amountOf(source);
  // XP neubývají a vyšší level čeká na nižší. Předmětů v bance ubýt může.
  const value = Math.min(target, isTraining ? Math.max(current, measure.value) : current);
  // Procenta z celkových XP by u tréninku začínala vysoko.
  const start = isTraining ? Math.min(starts[id] ?? measure.value, measure.value) : 0;
  const share = target > start ? (value - start) / (target - start) : 1;
  const planned = target - measure.value;
  const left = planned > 0 ? (target - value) / planned : 0;
  return {
    percent: Math.floor(share * 100 + 1e-9),
    leftMs: estimatedMs === null ? null : estimatedMs * left,
    count: isTraining ? null : { value, target },
  };
}

/** Doplní začátky nových tréninků. Známé nechá, jinak by procenta po každém přepočtu začínala od nuly. */
export function withStarts(steps: readonly GoalStep[], known: Starts): Starts {
  const added = steps.flatMap(({ id, measure, done }) =>
    !done && measure?.source.type === "experience" && known[id] === undefined
      ? [[id, measure.value] as const]
      : [],
  );
  return added.length > 0 ? { ...known, ...Object.fromEntries(added) } : known;
}
