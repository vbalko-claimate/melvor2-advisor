import { describe, expect, it } from "vitest";
import type { GoalStep } from "../src/contracts/advice.js";
import { layoutPlan } from "../src/web/plan-graph.js";

const step = (id: string, dependsOn: string[] = [], done = false): GoalStep => ({
  id,
  dependsOn,
  description: id,
  note: null,
  estimatedMs: 0,
  done,
  ready: false,
  training: null,
  fight: null,
});

describe("layoutPlan", () => {
  it("dá každý krok až za vše, na čem závisí", () => {
    const graph = layoutPlan([step("a"), step("b"), step("c", ["a"]), step("cíl", ["b", "c"])]);
    const columns = graph.steps.map(({ step: { id }, column }) => [id, column]);
    expect(columns).toEqual([
      ["a", 0],
      ["b", 1],
      ["c", 1],
      ["cíl", 2],
    ]);
    expect(graph.edges.map(({ from, to }) => `${from.step.id}>${to.step.id}`)).toEqual([
      "a>c",
      "b>cíl",
      "c>cíl",
    ]);
    expect(graph).toMatchObject({ columns: 3, rows: 2 });
  });

  it("čára přes víc sloupců má vlastní místo a nevede přes cizí krok", () => {
    const graph = layoutPlan([
      step("a"),
      step("b", ["a"]),
      step("c", ["b"]),
      step("cíl", ["c", "a"]),
    ]);
    const long = graph.edges.find(({ through }) => through.length > 0);
    expect(long).toMatchObject({ from: { step: { id: "a" } }, to: { step: { id: "cíl" } } });
    expect(long?.through.map(({ column }) => column)).toEqual([1, 2]);
    const cards = graph.steps.map(({ column, row }) => `${column} ${row}`);
    for (const { column, row } of long?.through ?? []) {
      expect(cards).not.toContain(`${column} ${row}`);
    }
  });

  it("hotové kroky vynechá i s jejich čarami", () => {
    const graph = layoutPlan([step("hotovo", [], true), step("cíl", ["hotovo"])]);
    expect(graph.steps).toMatchObject([{ step: { id: "cíl" }, column: 0, row: 0 }]);
    expect(graph.edges).toEqual([]);
    expect(layoutPlan([])).toMatchObject({ columns: 0, rows: 0 });
  });

  it("dva kroky nikdy nestojí na stejném místě a sousedí s těmi, ke kterým vedou", () => {
    const graph = layoutPlan([
      step("a"),
      step("b"),
      step("c"),
      step("x", ["b"]),
      step("y", ["a", "c"]),
      step("cíl", ["x", "y"]),
    ]);
    const places = graph.steps.map(({ column, row }) => `${column} ${row}`);
    expect(new Set(places).size).toBe(places.length);
    const rows = Object.fromEntries(graph.steps.map(({ step: { id }, row }) => [id, row]));
    expect(rows).toMatchObject({ x: 0, y: 1, b: 0 });
  });
});
