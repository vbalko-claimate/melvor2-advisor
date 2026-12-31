import { useState } from "react";
import type { Measurement, NextAdvice, NextStep, SkillStep } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";
import { AlertSetting } from "./Alert.js";
import { Away } from "./Away.js";
import { actionTitle } from "./action-title.js";
import { Breakdown } from "./Breakdown.js";
import { Busy } from "./Busy.js";
import { Chores } from "./Chores.js";
import type { SuggestedFight } from "./Equipment.js";
import { FightBreakdown } from "./FightBreakdown.js";
import { FightCard, fightTitle } from "./FightCard.js";
import { formatDuration, formatNumber, nameFromId } from "./format.js";
import { Gaps } from "./Gaps.js";
import { LaunchButton } from "./LaunchButton.js";
import { Progress } from "./Progress.js";
import { Runs } from "./Runs.js";
import { Choice } from "./Skills.js";
import { sceneFor } from "./scenes.js";
import type { Items } from "./use-character.js";
import { useGoal } from "./use-goal.js";
import { useExcludedSkills, useNextSteps } from "./use-next-steps.js";
import { useSkillCoverage } from "./use-skill-advice.js";

const REASONS: Record<NextStep["reason"], string> = {
  goal: "Vede k cíli",
  gap: "Chybí jinde",
  slayerTask: "Slayer úkol",
  unlock: "Brzy odemkneš",
  supplies: "Máš suroviny",
  lagging: "Zaostává",
};
const COMBAT = "MelvorBase:Combat" as GameId;

/** Co se dá z návrhů vyřadit: skill, nebo boj jako celek. */
const subject = (step: NextStep): GameId => (step.kind === "skill" ? step.action.skill : COMBAT);
const titleOf = (step: NextStep): string =>
  step.kind === "skill" ? actionTitle(step.action) : fightTitle(step);
const reasonOf = ({ kind, reason }: NextStep): string =>
  kind === "fight" && reason === "supplies" ? "Máš zásoby" : REASONS[reason];

type Mode = "now" | "away";
const MODES: [Mode, string][] = [
  ["now", "Teď"],
  ["away", "Bez dozoru"],
];

interface NowProps {
  state: GameState;
  items: Items | null;
  compareGear(fight: SuggestedFight): void;
}

/** Úvodní obrazovka: co dělat teď, nebo co nechat běžet přes noc. */
export function Now(props: NowProps) {
  const [mode, setMode] = useState<Mode>("now");
  const [excluded, setExcluded] = useExcludedSkills(props.state.characterId);
  const Content = mode === "now" ? Suggestions : Away;
  return (
    <>
      <div className="mode">
        <Choice<Mode> legend="Na kdy radit" options={MODES} value={mode} onChange={setMode} />
      </div>
      <Content {...props} excluded={excluded} setExcluded={setExcluded} />
      <Excluded excluded={excluded} setExcluded={setExcluded} />
    </>
  );
}

export interface ContentProps extends NowProps, ExcludedProps {}

interface ExcludedProps {
  excluded: GameId[];
  setExcluded(skills: GameId[]): void;
}

function Suggestions({ state, items, compareGear, excluded, setExcluded }: ContentProps) {
  const [goal] = useGoal(state.characterId);
  const { loaded, failure } = useNextSteps(state, excluded, goal);
  const { unsupported } = useSkillCoverage();
  // Bojové skilly zastupuje souboj.
  const withoutModel = unsupported.filter(({ byFighting }) => !byFighting);
  const [picked, setPicked] = useState<GameId | null>(null);
  const [opened, setOpened] = useState(false);

  // Hned po vyřazení ještě platí staré návrhy.
  const steps = loaded?.steps.filter((step) => !excluded.includes(subject(step))) ?? [];
  const current = steps.find((step) => subject(step) === picked) ?? steps[0];
  const nameOf = (id: GameId) => items?.[id]?.name ?? nameFromId(id);
  const exclude = (id: GameId) => setExcluded([...excluded, id]);
  const measurementOf = (skill: GameId, recipe: GameId | null) =>
    loaded?.measurements.find((entry) => entry.skill === skill && entry.recipe === recipe) ?? null;

  return (
    <>
      {!loaded && (
        <div aria-busy={!failure}>
          <h1>Co dělat teď</h1>
          {failure ? (
            <p>{failure.message}</p>
          ) : (
            <>
              <Busy
                text={goal ? "Hledám návrhy, počítám i cestu k tvému cíli." : "Hledám návrhy."}
              />
              {goal && <Progress />}
            </>
          )}
        </div>
      )}
      {loaded && !current && (
        <div className="empty">
          <h1>Teď nemám co navrhnout</h1>
          <p>
            {excluded.length > 0
              ? "U toho, co není vyřazené, nevidím blízké odemknutí, zásobu surovin ani zaostávání. Některý z vyřazených můžeš vrátit."
              : "U žádného skillu nevidím blízké odemknutí, zásobu surovin ani zaostávání. Nejlepší akce v jednom skillu najdeš v části Skilly."}
          </p>
        </div>
      )}
      {current?.kind === "fight" && (
        <FightCard
          step={current}
          state={state}
          isRunning={
            state.activeAction?.entity === COMBAT && state.activeAction.name === current.option.name
          }
          nameOf={nameOf}
          open={() => setOpened(true)}
          compareGear={() =>
            compareGear({ enemy: current.option.enemy, style: current.option.gear.style })
          }
          exclude={() => exclude(COMBAT)}
        />
      )}
      {current?.kind === "skill" && (
        <Step
          step={current}
          isRunning={
            state.activeAction?.entity === current.action.skill &&
            state.activeAction.recipe === current.action.recipe
          }
          nameOf={nameOf}
          open={() => setOpened(true)}
          exclude={() => exclude(current.action.skill)}
        />
      )}
      {steps.length > 1 && (
        <fieldset className="picks">
          <legend className="hidden">Návrhy</legend>
          {steps.map((step) => (
            <button
              key={subject(step)}
              type="button"
              className="pick"
              aria-pressed={step === current}
              onClick={() => setPicked(subject(step))}
            >
              <span>{reasonOf(step)}</span>
              <strong>{titleOf(step)}</strong>
              <span>
                {nameFromId(subject(step))}, {formatDuration(step.estimatedMs)}
              </span>
            </button>
          ))}
        </fieldset>
      )}
      {loaded && !excluded.includes(COMBAT) && loaded.fights !== "included" && (
        <p className="soft note">{fightNote(loaded.fights, failure !== null)}</p>
      )}
      {loaded && goal && (
        <p className="note">
          Návrhy počítají i s tvým cílem. Všechny kroky k němu najdeš v <a href="#cile">Cílech</a>.
        </p>
      )}
      {loaded && (
        <Running
          state={state}
          measurement={
            state.activeAction &&
            measurementOf(state.activeAction.entity, state.activeAction.recipe)
          }
        />
      )}
      <Runs state={state} recent />
      {loaded && <Chores chores={loaded.chores} />}
      {loaded && <Gaps gaps={loaded.gaps} nameOf={nameOf} />}
      {withoutModel.length > 0 && (
        <p className="soft note">
          Do porovnání zatím nepatří {withoutModel.map(({ skill }) => nameFromId(skill)).join(", ")}
          . Důvod najdeš u každého ve Skillech.
        </p>
      )}
      {opened && current?.kind === "fight" && (
        <FightBreakdown
          title={`${current.option.name}, ${nameFromId(current.option.gear.style)}`}
          fight={current.option.gear.fight}
          close={() => setOpened(false)}
        />
      )}
      {opened && current?.kind === "skill" && (
        <Breakdown
          action={current.action}
          metric="xpPerHour"
          measurement={measurementOf(current.action.skill, current.action.recipe)}
          close={() => setOpened(false)}
        />
      )}
    </>
  );
}

function Excluded({ excluded, setExcluded }: ExcludedProps) {
  if (excluded.length === 0) return null;
  return (
    <section>
      <h2>Vyřazené z návrhů</h2>
      <ul className="excluded">
        {excluded.map((skill) => (
          <li key={skill}>
            {nameFromId(skill)}
            <button
              type="button"
              className="link"
              aria-label={`Vrátit ${nameFromId(skill)}`}
              onClick={() => setExcluded(excluded.filter((id) => id !== skill))}
            >
              Vrátit
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Step({
  step,
  isRunning,
  nameOf,
  open,
  exclude,
}: {
  step: SkillStep;
  isRunning: boolean;
  nameOf(id: GameId): string;
  open(): void;
  exclude(): void;
}) {
  const { action, reasonText, estimatedMs, targetItem, targetLevel } = step;
  return (
    <div className="hero">
      <div>
        <h1>{actionTitle(action)}</h1>
        <p>
          {isRunning && "Už to děláš. "}
          {reasonText}
        </p>
        <div className="figures">
          <div>
            <b>{formatDuration(estimatedMs)}</b>
            <span>
              {targetItem
                ? `na ${formatNumber(targetItem.quantity)}× ${nameOf(targetItem.id)}`
                : targetLevel === null
                  ? "vystačí suroviny"
                  : `do levelu ${targetLevel}`}
            </span>
          </div>
          <div>
            <b>{formatNumber(action.xpPerHour.result)}</b>
            <span>XP za hodinu</span>
          </div>
        </div>
        <div className="buttons">
          <LaunchButton action={action} isRunning={isRunning} />
          <button type="button" className="outline" onClick={open}>
            Jak to vyšlo
          </button>
          <button type="button" className="outline" onClick={exclude}>
            Nenavrhovat {nameFromId(action.skill)}
          </button>
        </div>
      </div>
      <img src={sceneFor(action.skill)} alt="" />
    </div>
  );
}

function fightNote(fights: NextAdvice["fights"], failed: boolean): string {
  if (failed) return "Souboje se nepodařilo spočítat, návrhy jsou jen ze skillů.";
  if (fights === "none") return "Žádný souboj teď nejde vést bezpečně bez dozoru.";
  return "Ještě hledám vhodné souboje.";
}

function Running({
  state: { activeAction },
  measurement,
}: {
  state: GameState;
  measurement: Measurement | null;
}) {
  return (
    <section>
      <h2>Právě běží</h2>
      {!activeAction && <p>Teď nic neběží.</p>}
      {activeAction && (
        <p>
          {activeAction.name} ({nameFromId(activeAction.entity)})
          {measurement
            ? `, naměřeno ${formatNumber(measurement.xpPerHour)} XP za hodinu${comparison(measurement)}.`
            : ". Rychlost zatím není změřená."}
        </p>
      )}
      <AlertSetting />
    </section>
  );
}

function comparison({ deviation }: Measurement): string {
  if (deviation === null) return "";
  const percent = Math.round(Math.abs(deviation) * 100);
  if (percent === 0) return ", stejně jako podle výpočtu";
  return `, o ${percent} % ${deviation > 0 ? "víc" : "míň"} než podle výpočtu`;
}
