import { useState } from "react";
import type { GoalStep } from "../contracts/advice.js";
import { formatDuration } from "./format.js";
import { LaunchButton } from "./LaunchButton.js";
import { type Editing, StepChoices } from "./PlanChoices.js";
import { layoutPlan, type PlacedStep, type PlanEdge } from "./plan-graph.js";
import { COMBAT, type StepState, stepStates } from "./plan-state.js";
import { useAutomation } from "./use-automation.js";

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
export function PlanMap({ steps, editing }: { steps: GoalStep[]; editing: Editing }) {
  const { activeAction } = editing.state;
  const automation = useAutomation();
  const [picked, setPicked] = useState<string | null>(null);
  const states = stepStates(steps, activeAction, automation?.status.skills ?? null);
  const stateOf = ({ id }: GoalStep) => states.get(id) ?? "later";
  const { steps: placed, edges, columns, rows } = layoutPlan(steps);
  const current =
    placed.find(({ step }) => step.id === picked) ??
    placed.find(({ step }) => states.get(step.id) === "running") ??
    placed.find(({ step }) => step.ready) ??
    placed[0];
  if (!current) return null;
  const width = columns * (WIDTH + GAP_X) - GAP_X;
  const height = rows * (HEIGHT + GAP_Y) - GAP_Y;
  const namesOf = (list: PlacedStep[]) => list.map(({ step }) => step.description).join(", ");
  const { making, ready, combat, fight } = current.step;
  const canFight = automation?.status.skills.includes(COMBAT) ?? false;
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
                className={CLASSES[stateOf(step)]}
                aria-pressed={entry === current}
                title={step.description}
                style={{ left: left(entry), top: top(entry), width: WIDTH, height: HEIGHT }}
                onClick={() => setPicked(step.id)}
              >
                <strong>{step.description}</strong>
                <span>
                  {LABELS[stateOf(step)] && <b>{LABELS[stateOf(step)]}</b>}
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
          {` ${DETAILS[stateOf(current.step)]}`}
        </p>
        {fight && !combat && stateOf(current.step) === "yours" && canFight && (
          <p>Automatika ho nepustí, protože by nebyl bezpečný ani s jídlem.</p>
        )}
        {combat?.needsFood && <p>Bezpečný je jen s jídlem. Automatika ho hlídá a včas skončí.</p>}
        {combat && combat.setup.length > 0 && stateOf(current.step) !== "running" && (
          <p>
            {canFight ? "Aby ho plán pustil sám, nejdřív " : "Nejdřív "}
            {combat.setup.join(", ")}.
          </p>
        )}
        {making && ready && (
          <div className="buttons">
            <LaunchButton
              action={making}
              product={{ id: making.item, quantity: making.quantity }}
              isRunning={
                activeAction?.entity === making.skill && activeAction.recipe === making.recipe
              }
            />
          </div>
        )}
        {!current.step.done && (
          <StepChoices key={current.step.id} step={current.step} editing={editing} />
        )}
      </div>
    </>
  );
}

/** Stav slovem. Barva sama by nestačila. */
const LABELS: Record<StepState, string | null> = {
  running: "běží, ",
  yours: "na tobě, ",
  automatic: "půjde samo, ",
  ready: "na řadě, ",
  later: null,
};
const CLASSES: Record<StepState, string> = {
  running: "node running",
  yours: "node yours",
  automatic: "node ready",
  ready: "node ready",
  later: "node",
};
const DETAILS: Record<StepState, string> = {
  running: "Právě běží ve hře.",
  yours: "Tenhle krok je na tobě.",
  automatic: "Plán ho pustí sám.",
  ready: "",
  later: "",
};

function timeOf({ estimatedMs }: GoalStep): string {
  if (estimatedMs === null) return "čas neznám";
  return estimatedMs > 0 ? formatDuration(estimatedMs) : "hned";
}
