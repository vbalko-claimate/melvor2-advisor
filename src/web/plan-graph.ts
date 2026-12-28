import type { GoalStep } from "../contracts/advice.js";

interface Place {
  /** Cíl je v posledním sloupci. */
  column: number;
  row: number;
}

export interface PlacedStep extends Place {
  step: GoalStep;
}

export interface PlanEdge {
  from: PlacedStep;
  to: PlacedStep;
  /** Volná místa ve sloupcích mezi kroky, kudy čára projde. */
  through: Place[];
}

export interface PlanGraph {
  steps: PlacedStep[];
  /** Jen mezi zobrazenými kroky. */
  edges: PlanEdge[];
  columns: number;
  rows: number;
}

/** Rozmístí zbývající kroky tak, aby každý stál hned před prvním, který na něj čeká. */
export function layoutPlan(steps: readonly GoalStep[]): PlanGraph {
  const open = steps.filter(({ done }) => !done);
  const known = new Set(open.map(({ id }) => id));
  /** Kolik kroků zbývá od daného kroku k cíli. */
  const distance = new Map<string, number>();
  // Kroky přicházejí v pořadí, ve kterém závisí jen na předchozích, takže odzadu.
  for (const { id, dependsOn } of open.toReversed()) {
    const own = distance.get(id) ?? 0;
    distance.set(id, own);
    for (const key of dependsOn) {
      if (known.has(key)) distance.set(key, Math.max(distance.get(key) ?? 0, own + 1));
    }
  }
  const columns: Place[][] = Array.from(
    { length: open.length > 0 ? Math.max(...distance.values()) + 1 : 0 },
    () => [],
  );
  const placed = new Map<string, PlacedStep>();
  for (const step of open) {
    const own = { step, column: columns.length - 1 - (distance.get(step.id) ?? 0), row: 0 };
    placed.set(step.id, own);
    columns[own.column]?.push(own);
  }
  /** Kam z místa vedou čáry v dalším sloupci. */
  const next = new Map<Place, Place[]>();
  const link = (from: Place, to: Place) => next.set(from, [...(next.get(from) ?? []), to]);
  const edges = [...placed.values()].flatMap((to) =>
    to.step.dependsOn.flatMap((key): PlanEdge[] => {
      const from = placed.get(key);
      if (!from) return [];
      const through: Place[] = [];
      for (let column = from.column + 1; column < to.column; column++) {
        const place = { column, row: 0 };
        through.push(place);
        columns[column]?.push(place);
      }
      const path = [from, ...through, to];
      for (const [index, place] of path.entries()) {
        const following = path[index + 1];
        if (following) link(place, following);
      }
      return [{ from, to, through }];
    }),
  );
  // Co vede ke stejnému místu, patří k sobě. Řadí se proto od cíle zpátky.
  for (const column of columns.toReversed()) {
    const pull = (place: Place) => {
      const rows = (next.get(place) ?? []).map(({ row }) => row);
      return rows.length > 0 ? rows.reduce((sum, row) => sum + row, 0) / rows.length : 0;
    };
    const order = new Map(column.map((place) => [place, pull(place)]));
    column.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    for (const [row, place] of column.entries()) place.row = row;
  }
  return {
    steps: [...placed.values()],
    edges,
    columns: columns.length,
    rows: Math.max(0, ...columns.map(({ length }) => length)),
  };
}
