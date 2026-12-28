import { useState } from "react";
import type { GoalStep } from "../contracts/advice.js";
import { formatDuration } from "./format.js";
import { layoutPlan, type PlacedStep, type PlanEdge } from "./plan-graph.js";

const WIDTH = 176;
const HEIGHT = 108;
const GAP_X = 40;
const GAP_Y = 18;

const left = ({ column }: Place) => column * (WIDTH + GAP_X);
const top = ({ row }: Place) => row * (HEIGHT + GAP_Y);

type Place = Pick<PlacedStep, "column" | "row">;

/** Čára mezi kartami. Sloupce, které přeskakuje, projde rovně volným místem. */
function pathOf({ from, to, through }: PlanEdge): string {
  let before = top(from) + HEIGHT / 2;
  let d = `M${left(from) + WIDTH} ${before}`;
  for (const place of [...through, to]) {
    const [x, y] = [left(place), top(place) + HEIGHT / 2];
    const middle = x - GAP_X / 2;
    d += `C${middle} ${before} ${middle} ${y} ${x} ${y}`;
    before = y;
    if (place !== to) d += `H${x + WIDTH}`;
  }
  return d;
}

/** Plán jako graf: vpravo cíl, před ním všechno, co k němu vede. Vybraný krok ukáže podrobnosti pod grafem. */
export function PlanMap({ steps }: { steps: GoalStep[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const { steps: placed, edges, columns, rows } = layoutPlan(steps);
  const current =
    placed.find(({ step }) => step.id === picked) ??
    placed.find(({ step }) => step.ready) ??
    placed[0];
  if (!current) return null;
  const width = columns * (WIDTH + GAP_X) - GAP_X;
  const height = rows * (HEIGHT + GAP_Y) - GAP_Y;
  const namesOf = (list: PlacedStep[]) => list.map(({ step }) => step.description).join(", ");
  const before = edges.filter(({ to }) => to === current).map(({ from }) => from);
  const after = edges.filter(({ from }) => from === current).map(({ to }) => to);

  return (
    <>
      <section className="map" aria-label="Graf plánu">
        <div style={{ width, height }}>
          <svg width={width} height={height} aria-hidden="true">
            {edges.map((edge) => (
              <path
                key={`${edge.from.step.id} ${edge.to.step.id}`}
                className={edge.from === current || edge.to === current ? "active" : undefined}
                d={pathOf(edge)}
              />
            ))}
          </svg>
          {placed.map((entry) => {
            const { step } = entry;
            return (
              <button
                key={step.id}
                type="button"
                className={step.ready ? "node ready" : "node"}
                aria-pressed={entry === current}
                title={step.description}
                style={{ left: left(entry), top: top(entry), width: WIDTH, height: HEIGHT }}
                onClick={() => setPicked(step.id)}
              >
                <strong>{step.description}</strong>
                <span>
                  {step.ready && <b className="good">na řadě, </b>}
                  {timeOf(step)}
                </span>
              </button>
            );
          })}
        </div>
      </section>
      <div className="node-detail" aria-live="polite">
        <h3>{current.step.description}</h3>
        {current.step.note && <p>{current.step.note}</p>}
        <p className="soft">
          {before.length > 0 ? `Nejdřív: ${namesOf(before)}. ` : "Můžeš začít hned. "}
          {after.length > 0 ? `Potom půjde: ${namesOf(after)}.` : "Tohle je cíl."}
        </p>
      </div>
    </>
  );
}

function timeOf({ estimatedMs }: GoalStep): string {
  if (estimatedMs === null) return "čas neznám";
  return estimatedMs > 0 ? formatDuration(estimatedMs) : "hned";
}
