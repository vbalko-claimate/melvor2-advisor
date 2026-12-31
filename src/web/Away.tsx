import { useState } from "react";
import type { UnattendedAdvice, UnattendedOption } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import { actionTitle } from "./action-title.js";
import { Breakdown } from "./Breakdown.js";
import { Busy } from "./Busy.js";
import { Chores } from "./Chores.js";
import { FightBreakdown } from "./FightBreakdown.js";
import { FightSetup } from "./FightCard.js";
import { formatDuration, formatNumber, nameFromId } from "./format.js";
import { Gaps } from "./Gaps.js";
import { LaunchButton } from "./LaunchButton.js";
import type { ContentProps } from "./Now.js";
import { Runs } from "./Runs.js";
import { sceneFor } from "./scenes.js";
import { useGoal } from "./use-goal.js";
import { useUnattended } from "./use-next-steps.js";

const COMBAT = "MelvorBase:Combat" as GameId;
const DEFAULT_HOURS = "8";
const HOURS_KEY = "away-hours";
/** Shodně se serverem. */
const MAX_HOURS = 72;
/** Nejdelší běh vypnuté hry, který máme ověřený na savech. */
const VERIFIED_OFFLINE_HOURS = 15;

const subject = (option: UnattendedOption): GameId =>
  option.kind === "skill" ? option.action.skill : COMBAT;
const titleOf = (option: UnattendedOption): string =>
  option.kind === "skill" ? actionTitle(option.action) : `Poraz ${option.option.name}`;
/** Stejný skill může mít akci v obou tabulkách. */
const keyOf = (option: UnattendedOption): string =>
  option.kind === "skill" ? option.action.recipe : option.option.enemy;

/** Co nechat běžet, když u hry nikdo nebude. */
export function Away({ state, items, compareGear, excluded, setExcluded }: ContentProps) {
  const [text, setText] = useState(readHours);
  const value = Number(text.replace(",", "."));
  const hours = value > 0 && value <= MAX_HOURS ? value : null;
  const [goal] = useGoal(state.characterId);
  const { advice, failure } = useUnattended(state, excluded, goal, hours);
  const [picked, setPicked] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);

  // Hned po vyřazení ještě platí staré návrhy.
  const visible = (list: UnattendedOption[] = []) =>
    list.filter((option) => !excluded.includes(subject(option)));
  const options = visible(advice?.options);
  const tooShort = visible(advice?.tooShort);
  const current =
    [...options, ...tooShort].find((option) => keyOf(option) === picked) ?? options[0];
  const nameOf = (id: GameId) => items?.[id]?.name ?? nameFromId(id);
  const duration = advice ? formatDuration(advice.durationMs) : "";

  return (
    <>
      <div className="controls">
        <label>
          Kolik hodin nebudeš u hry
          <input
            type="number"
            min="0.5"
            max={MAX_HOURS}
            step="any"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              writeHours(event.target.value);
            }}
          />
        </label>
      </div>
      {hours === null && <p role="alert">Zadej počet hodin od 0 do {MAX_HOURS}.</p>}
      {failure && <p>{failure.message}</p>}
      {hours !== null && !advice && !failure && <Busy text="Počítám, co vydrží bez dozoru." />}
      {hours !== null && advice && (
        <>
          {current ? (
            <Card
              option={current}
              state={state}
              running={state.activeAction?.recipe ?? null}
              durationMs={advice.durationMs}
              nameOf={nameOf}
              open={() => setOpened(true)}
              compareGear={compareGear}
              exclude={() => setExcluded([...excluded, subject(current)])}
            />
          ) : (
            <div className="empty">
              <h1>Celou dobu nic nevydrží</h1>
              <p>Zkus kratší dobu, nebo vyber něco z toho, co skončí dřív.</p>
            </div>
          )}
          {!excluded.includes(COMBAT) && advice.fights !== "included" && (
            <p className="soft note">
              {advice.fights === "none"
                ? "Žádný souboj teď nejde vést bezpečně bez dozoru."
                : failure
                  ? "Souboje se nepodařilo spočítat."
                  : "Ještě hledám vhodné souboje."}
            </p>
          )}
          {hours > VERIFIED_OFFLINE_HOURS && (
            <p className="note">
              Pokud hru vypneš, máme ověřených jen {VERIFIED_OFFLINE_HOURS} hodin postupu v kuse.
              Jestli dopočítá i delší dobu, nevíme.
            </p>
          )}
          {options.length > 0 && (
            <Options
              title={`Vydrží ${duration}`}
              options={options}
              current={current}
              pick={(option) => setPicked(keyOf(option))}
            />
          )}
          {tooShort.length > 0 && (
            <Options
              title="Skončí dřív"
              note="Dojdou ti suroviny, jídlo nebo střelivo. Když je před odchodem doplníš, můžou vyjít líp."
              options={tooShort}
              current={current}
              pick={(option) => setPicked(keyOf(option))}
            />
          )}
          <Chores chores={advice.chores} />
          <Gaps gaps={advice.gaps} nameOf={nameOf} />
          <Runs state={state} />
          <Unsuitable list={advice.unsuitable} />
        </>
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
          measurement={null}
          close={() => setOpened(false)}
        />
      )}
    </>
  );
}

function Card({
  option,
  state,
  running,
  durationMs,
  nameOf,
  open,
  compareGear,
  exclude,
}: {
  option: UnattendedOption;
  state: ContentProps["state"];
  /** Recept, který ve hře právě běží. */
  running: string | null;
  durationMs: number;
  nameOf(id: GameId): string;
  open(): void;
  compareGear: ContentProps["compareGear"];
  exclude(): void;
}) {
  const { lastsForMs, progress, reasonText } = option;
  const [main] = progress;
  const endsEarly = lastsForMs !== null && lastsForMs < durationMs;
  return (
    <div className="hero">
      <div>
        <h1>{titleOf(option)}</h1>
        <p>
          {reasonText && `${reasonText} `}
          {lastsForMs === null
            ? "Nic nespotřebovává, takže poběží celou dobu."
            : `Zásoby vystačí na ${formatDuration(lastsForMs)}${endsEarly ? ", pak se to zastaví" : ""}.`}
        </p>
        <div className="figures">
          {main && (
            <div>
              <b>{levelText(main)}</b>
              <span>{nameFromId(main.skill)}</span>
            </div>
          )}
          <div>
            <b>{formatNumber(experienceOf(option))}</b>
            <span>XP celkem</span>
          </div>
          {option.kind === "fight" && (
            <div>
              <b>{formatNumber(option.kills)}</b>
              <span>zabití</span>
            </div>
          )}
        </div>
        {option.kind === "fight" && (
          <FightSetup option={option.option} state={state} nameOf={nameOf} />
        )}
        <div className="buttons">
          {option.kind === "skill" && (
            <LaunchButton action={option.action} isRunning={option.action.recipe === running} />
          )}
          {option.kind === "fight" && (
            <button
              type="button"
              className="outline"
              onClick={() =>
                compareGear({ enemy: option.option.enemy, style: option.option.gear.style })
              }
            >
              Porovnat sestavy
            </button>
          )}
          <button type="button" className="outline" onClick={open}>
            Jak to vyšlo
          </button>
          <button type="button" className="outline" onClick={exclude}>
            Nenavrhovat {option.kind === "fight" ? "boj" : nameFromId(option.action.skill)}
          </button>
        </div>
      </div>
      <img src={sceneFor(option.kind === "skill" ? option.action.skill : undefined)} alt="" />
    </div>
  );
}

function Options({
  title,
  note,
  options,
  current,
  pick,
}: {
  title: string;
  note?: string;
  options: UnattendedOption[];
  current: UnattendedOption | undefined;
  pick(option: UnattendedOption): void;
}) {
  return (
    <section>
      <h2>{title}</h2>
      {note && <p className="soft">{note}</p>}
      <table>
        <thead>
          <tr>
            <th scope="col">Akce</th>
            <th scope="col">Level</th>
            <th scope="col" className="number">
              XP
            </th>
            <th scope="col" className="number">
              Vystačí na
            </th>
          </tr>
        </thead>
        <tbody>
          {options.map((option) => (
            <tr key={keyOf(option)}>
              <td>
                <button
                  type="button"
                  className="link"
                  aria-pressed={option === current}
                  onClick={() => {
                    pick(option);
                    window.scrollTo({ top: 0 });
                  }}
                >
                  {titleOf(option)}
                </button>
              </td>
              <td>
                {option.progress.map((entry) => (
                  <div key={entry.skill}>
                    {nameFromId(entry.skill)} {levelText(entry)}
                  </div>
                ))}
              </td>
              <td className="number">{formatNumber(experienceOf(option))}</td>
              <td className="number">
                {option.lastsForMs === null ? "bez omezení" : formatDuration(option.lastsForMs)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Unsuitable({ list }: { list: UnattendedAdvice["unsuitable"] }) {
  if (list.length === 0) return null;
  return (
    <section>
      <h2>Bez dozoru nedoporučuju</h2>
      <ul className="plain">
        {list.map(({ skill, reason }) => (
          <li key={skill}>
            {nameFromId(skill)}: {reason}
          </li>
        ))}
      </ul>
    </section>
  );
}

const experienceOf = ({ progress }: UnattendedOption): number =>
  progress.reduce((sum, { experience }) => sum + experience, 0);

const levelText = ({ fromLevel, toLevel }: UnattendedOption["progress"][number]): string =>
  fromLevel === toLevel ? `${fromLevel}` : `${fromLevel} → ${toLevel}`;

function readHours(): string {
  try {
    return localStorage.getItem(HOURS_KEY) ?? DEFAULT_HOURS;
  } catch {
    return DEFAULT_HOURS;
  }
}

function writeHours(hours: string): void {
  try {
    localStorage.setItem(HOURS_KEY, hours);
  } catch {
    // Bez úložiště platí jen do obnovení stránky.
  }
}
