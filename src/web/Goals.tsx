import { type FormEvent, useState } from "react";
import type { Goal, GoalPlan, GoalStep } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";
import { MAX_LEVEL } from "../save-reader/experience.js";
import type { ApiFailure } from "./api.js";
import { Busy } from "./Busy.js";
import { DoneSteps } from "./DoneSteps.js";
import { formatDuration, formatLeft, formatNumber, nameFromId } from "./format.js";
import { Mark } from "./Mark.js";
import { Outfit } from "./Outfit.js";
import { Picker, type PickerOption } from "./Picker.js";
import { ChoiceList, type Editing } from "./PlanChoices.js";
import { PlanMap } from "./PlanMap.js";
import { PlanRun } from "./PlanRun.js";
import { Progress } from "./Progress.js";
import { Choice } from "./Skills.js";
import type { StepProgress } from "./step-progress.js";
import type { Items } from "./use-character.js";
import { IN_DUNGEON, toOption, useEnemies } from "./use-combat.js";
import { useGoal, useGoalOptions, useGoalPlan } from "./use-goal.js";
import { useStepProgress } from "./use-step-progress.js";

/** Zamčená akce se vybírá u skillu, ve formuláři by jich bylo moc. */
type GoalType = Exclude<Goal["type"], "action">;
type Option = PickerOption<GameId>;

const TYPES: [GoalType, string][] = [
  ["level", "Level"],
  ["item", "Předmět"],
  ["dungeon", "Dungeon"],
  ["quest", "Quest"],
  ["enemy", "Nepřítel"],
  ["slayerTask", "Slayer úkol"],
];
/** Podle čeho jde výběr zúžit. */
const FILTERS: Partial<Record<GoalType, { label: string; none: string }>> = {
  item: { label: "Druh", none: "Ostatní" },
  enemy: { label: "Oblast", none: IN_DUNGEON },
};
type View = "graph" | "list";
const VIEWS: [View, string][] = [
  ["graph", "Graf"],
  ["list", "Seznam"],
];
const NO_STEPS: GoalStep[] = [];
/** Kolik zbývajících kroků ukázat, než si hráč řekne o všechny. */
const STEP_LIMIT = 10;

/** Cesta ke zvolenému cíli krok za krokem. */
export function Goals({ state, items }: { state: GameState; items: Items | null }) {
  const [goal, setGoal] = useGoal(state.characterId);
  const { plan, failure } = useGoalPlan(state, goal);

  const choose = (next: Goal | null) => {
    setGoal(next);
    window.scrollTo(0, 0);
  };

  return (
    <>
      {!goal && (
        <>
          <h1>Kam se chceš dostat?</h1>
          <p>
            Vyber cíl a dostaneš graf kroků, které k němu vedou. Zamčenou akci naplánuješ u jejího
            skillu v části <a href="#skilly">Skilly</a>.
          </p>
        </>
      )}
      {goal && !plan && !failure && (
        <div aria-busy="true">
          <h1>Hledám cestu k cíli</h1>
          <p className="soft">
            U velkých cílů to trvá několik vteřin, u nepřítele, na kterého ještě nemáš, i přes
            minutu.
          </p>
          <Busy key={JSON.stringify(goal)} text="Zkouším cesty a sestavy." />
          <Progress />
        </div>
      )}
      {goal && !plan && failure && (
        <>
          <h1>Plán se nepovedl</h1>
          <Failure failure={failure} />
        </>
      )}
      {goal && plan && (
        <>
          <Plan
            key={JSON.stringify(goal)}
            plan={plan}
            editing={{ goal, items, state, change: setGoal }}
          />
          {failure && <Failure failure={failure} />}
        </>
      )}
      {goal && <ChoiceList editing={{ goal, items, state, change: setGoal }} />}
      <section>
        {goal && <h2>Jiný cíl</h2>}
        <GoalForm state={state} items={items} goal={goal} choose={choose} />
      </section>
    </>
  );
}

function Failure({ failure }: { failure: ApiFailure }) {
  return <p>{failure.message} Zkusím to znovu s dalším savem.</p>;
}

function Plan({ plan, editing }: { plan: GoalPlan; editing: Editing }) {
  const { goal, state } = editing;
  const steps = plan.status === "impossible" ? NO_STEPS : plan.steps;
  const progress = useStepProgress(state, goal, steps);
  const [all, setAll] = useState(false);
  const [view, setView] = useState<View>("graph");
  if (plan.status === "impossible") {
    return (
      <>
        <h1>K tomuhle cíli cestu neznám</h1>
        <p>{plan.reason}</p>
      </>
    );
  }
  const { unknownSteps } = plan;
  const open = steps.filter(({ done }) => !done);
  const past = plan.past ?? [];
  // Splněné kroky s časem si pamatuje server, zbytek zná jen plán.
  const before = steps.filter((step) => step.done && !past.some(({ id }) => id === step.id));
  const doneCount = past.length + before.length;
  const stepCount = doneCount + open.length;
  const estimatedMs = open.reduce((sum, { id }) => sum + (progress.get(id)?.leftMs ?? 0), 0);
  // Poslední krok je vždycky samotný cíl.
  const title = steps.at(-1)?.description;
  if (open.length === 0) {
    return (
      <>
        <h1>Cíl máš splněný</h1>
        <p>„{title}“ už je hotové. Můžeš si vybrat další cíl.</p>
        <DoneSteps past={past} before={before} />
      </>
    );
  }
  return (
    <>
      <h1>{title}</h1>
      <p>
        Hotovo {doneCount} z {stepCount} kroků.
        {estimatedMs > 0 && ` Zbývá asi ${formatDuration(estimatedMs)} hraní.`}
        {unknownSteps > 0 &&
          ` ${unknownSteps === 1 ? "U jednoho kroku" : `U ${unknownSteps} kroků`} čas odhadnout neumím${estimatedMs > 0 ? " a v součtu není" : ""}.`}
      </p>
      <div className="bar progress">
        <i style={{ width: `${(doneCount / stepCount) * 100}%` }} />
      </div>
      <h2>Co zbývá</h2>
      <PlanRun goal={goal} steps={open} progress={progress} state={state} />
      <Choice<View> legend="Zobrazení plánu" options={VIEWS} value={view} onChange={setView} />
      {view === "graph" && <PlanMap steps={steps} progress={progress} editing={editing} />}
      {view === "list" && (
        <Steps
          steps={all ? open : open.slice(0, STEP_LIMIT)}
          progress={progress}
          editing={editing}
        />
      )}
      {view === "list" && open.length > STEP_LIMIT && !all && (
        <button type="button" className="outline more" onClick={() => setAll(true)}>
          Ukázat všech {open.length} kroků
        </button>
      )}
      <DoneSteps past={past} before={before} />
    </>
  );
}

function Steps({
  steps,
  progress,
  editing: { state, items },
}: {
  steps: GoalStep[];
  progress: ReadonlyMap<string, StepProgress>;
  editing: Editing;
}) {
  return (
    <ol className="steps">
      {steps.map(({ id, description, note, done, ready, loadout }) => {
        const { percent = null, leftMs = null } = progress.get(id) ?? {};
        return (
          <li key={id}>
            <Mark done={done} />
            <div>
              <strong>{description}</strong>
              {ready && <span className="good"> na řadě</span>}
              {note && <small>{note}</small>}
              {loadout && (
                <details open={ready}>
                  <summary>Výbava na souboj</summary>
                  <Outfit
                    loadout={loadout}
                    state={state}
                    nameOf={(own) => items?.[own]?.name ?? nameFromId(own)}
                  />
                </details>
              )}
            </div>
            {!done && (
              <span className={leftMs === null ? "soft" : undefined}>
                {percent !== null && percent > 0 && `${percent} %, `}
                {percent === 100 ? "hotovo" : formatLeft(leftMs)}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function GoalForm({
  state,
  items,
  goal,
  choose,
}: {
  state: GameState;
  items: Items | null;
  goal: Goal | null;
  choose(goal: Goal | null): void;
}) {
  const enemies = useEnemies();
  const { options, failure } = useGoalOptions(state.characterId);
  const [type, setType] = useState<GoalType>(goal && goal.type !== "action" ? goal.type : "level");
  const [picked, setPicked] = useState<Partial<Record<GoalType, GameId>>>({});
  const [level, setLevel] = useState("");
  const [quantity, setQuantity] = useState("1");

  const choices: Record<GoalType, Option[]> = {
    level: state.skills.map(({ id }) => ({ id, name: nameFromId(id) })).sort(byName),
    item: Object.entries(items ?? {})
      .map(([id, { name, slot }]) => ({
        id: id as GameId,
        name,
        group: slot && nameFromId(slot),
      }))
      .sort(byName),
    dungeon: options?.dungeons ?? [],
    quest: options?.quests ?? [],
    enemy: enemies.map(toOption),
    slayerTask: state.slayerTasks
      .filter(({ killed, total }) => killed < total)
      .map(({ enemy, killed, total }) => ({
        id: enemy,
        name: `${enemies.find(({ id }) => id === enemy)?.name ?? nameFromId(enemy)}, zbývá ${formatNumber(total - killed)}×`,
      })),
  };
  const id = picked[type] ?? null;
  const current = state.skills.find((skill) => skill.id === id)?.level ?? null;

  const changeType = (next: GoalType) => setType(next);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!id) return;
    choose(toGoal(type, id, Number(level), Number(quantity)));
  };

  return (
    <form className="row controls" onSubmit={submit}>
      <Choice legend="Druh cíle" options={TYPES} value={type} onChange={changeType} />
      <Picker
        key={type}
        required
        filter={FILTERS[type]}
        label={type === "level" ? "Skill" : (TYPES.find(([key]) => key === type)?.[1] ?? "")}
        options={choices[type]}
        value={id}
        onChange={(next) => setPicked({ ...picked, [type]: next })}
      />
      {type === "level" && (
        <label htmlFor="goal-level">
          {current === null ? "Level" : `Level, teď máš ${formatNumber(current)}`}
          <input
            id="goal-level"
            type="number"
            required
            min={1}
            max={MAX_LEVEL}
            value={level}
            onChange={(event) => setLevel(event.target.value)}
          />
        </label>
      )}
      {type === "item" && (
        <label htmlFor="goal-quantity">
          Kolik jich chceš mít
          <input
            id="goal-quantity"
            type="number"
            required
            min={1}
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
          />
        </label>
      )}
      <button type="submit" className="outline">
        Naplánovat
      </button>
      {goal && (
        <button type="button" className="link" onClick={() => choose(null)}>
          Zrušit cíl
        </button>
      )}
      {failure && (type === "dungeon" || type === "quest") && <p>{failure.message}</p>}
    </form>
  );
}

const byName = (a: Option, b: Option) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

function toGoal(type: GoalType, id: GameId, level: number, quantity: number): Goal {
  switch (type) {
    case "level":
      return { type, skill: id, level };
    case "item":
      return { type, item: id, quantity };
    case "dungeon":
      return { type, dungeon: id };
    case "quest":
      return { type, quest: id };
    case "enemy":
    case "slayerTask":
      return { type, enemy: id };
  }
}
