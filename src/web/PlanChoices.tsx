import { type FormEvent, useState } from "react";
import type { ExtraStep, Goal, GoalStep, PlanChoices } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";
import { CHOICE_LIMIT } from "../engine/goal-input.js";
import { extraStep, missingOf } from "../engine/plan-choices.js";
import { formatNumber, nameFromId } from "./format.js";
import { Picker } from "./Picker.js";
import type { Items } from "./use-character.js";

export interface Editing {
  goal: Goal;
  items: Items | null;
  state: GameState;
  change(goal: Goal): void;
}

/** Cíl s jinými úpravami. Prázdné seznamy vynechá, aby byl stejný jako cíl bez úprav. */
function edited(goal: Goal, changes: PlanChoices): Goal {
  const { avoid = [], prepare = [], ...target } = { ...goal, ...changes };
  return {
    ...target,
    ...(avoid.length > 0 && { avoid }),
    ...(prepare.length > 0 && { prepare }),
  };
}

const nameOf = (item: GameId, items: Items | null) => items?.[item]?.name ?? nameFromId(item);

/** Co jde u vybraného kroku změnit: vypnout činnost, nebo si před ním něco připravit. */
export function StepChoices({ step, editing }: { step: GoalStep; editing: Editing }) {
  const { goal, items, state, change } = editing;
  const [item, setItem] = useState<GameId | null>(null);
  const [quantity, setQuantity] = useState("");
  const avoid = goal.avoid ?? [];
  const prepare = goal.prepare ?? [];
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!item) return;
    const extra = extraStep(state, step.id, item, Number(quantity));
    const others = prepare.filter((own) => own.item !== item || own.before !== step.id);
    change(edited(goal, { prepare: [...others, extra] }));
  };
  const options = Object.entries(items ?? {})
    .map(([id, { name }]) => ({ id: id as GameId, name }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const owned = item && (state.bank.find(({ id }) => id === item)?.quantity ?? 0);
  return (
    <>
      {step.activities.length > 0 && avoid.length < CHOICE_LIMIT && (
        <div className="buttons">
          {step.activities.map((activity) => (
            <button
              key={activity.id}
              type="button"
              className="outline"
              onClick={() => change(edited(goal, { avoid: [...avoid, activity] }))}
            >
              Zkusit cestu bez „{activity.name}“
            </button>
          ))}
        </div>
      )}
      {prepare.length < CHOICE_LIMIT && (
        <details>
          <summary>Připravit si něco před tímhle krokem</summary>
          <form className="row controls" onSubmit={add}>
            <Picker<GameId>
              required
              label="Předmět"
              options={options}
              value={item}
              onChange={setItem}
            />
            <label htmlFor="extra-quantity">
              {owned === null ? "Kolik jich chceš mít" : `Kolik, teď máš ${formatNumber(owned)}`}
              <input
                id="extra-quantity"
                type="number"
                required
                min={(owned ?? 0) + 1}
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
            </label>
            <button type="submit" className="outline">
              Přidat do plánu
            </button>
          </form>
        </details>
      )}
    </>
  );
}

/** Přehled vlastních úprav. Zůstává vidět i u plánu, který kvůli nim nejde sestavit. */
export function ChoiceList({ editing }: { editing: Editing }) {
  const { goal, items, state, change } = editing;
  const avoid = goal.avoid ?? [];
  const prepare = goal.prepare ?? [];
  if (avoid.length + prepare.length === 0) return null;
  const left = (extra: ExtraStep) => missingOf(state, extra);
  return (
    <section>
      <h2>Tvoje úpravy plánu</h2>
      <ul className="choices">
        {avoid.map((activity) => (
          <li key={activity.id}>
            <span>Nepoužívat {activity.name}</span>
            <button
              type="button"
              className="link"
              aria-label={`Vrátit ${activity.name}`}
              onClick={() =>
                change(edited(goal, { avoid: avoid.filter((own) => own !== activity) }))
              }
            >
              Vrátit
            </button>
          </li>
        ))}
        {prepare.map((extra) => (
          <li key={`${extra.before} ${extra.item}`}>
            <span>
              Připravit {formatNumber(extra.quantity)}× {nameOf(extra.item, items)}
              <span className="soft">
                {left(extra) > 0 ? `, zbývá ${formatNumber(left(extra))}` : ", hotovo"}
              </span>
            </span>
            <button
              type="button"
              className="link"
              aria-label={`Odebrat ${nameOf(extra.item, items)}`}
              onClick={() =>
                change(edited(goal, { prepare: prepare.filter((own) => own !== extra) }))
              }
            >
              Odebrat
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
