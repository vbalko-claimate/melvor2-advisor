import { useState } from "react";
import type { ActionAdvice, Measurement, SkillAdvice, SkillMetric } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { Requirement } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { Breakdown } from "./Breakdown.js";
import { formatDuration, formatNumber, levelProgress, nameFromId } from "./format.js";
import { sceneFor } from "./scenes.js";
import type { Items } from "./use-character.js";
import { useSkillAdvice, useSupportedSkills } from "./use-skill-advice.js";

const METRICS: Record<SkillMetric, string> = { xpPerHour: "XP", gpPerHour: "GP" };
const VERBS: Record<GameId, string> = {
  "MelvorBase:Fishing": "Rybař na místě",
  "MelvorBase:Mining": "Těž",
  "MelvorBase:Woodcutting": "Kácej",
};

interface SkillsProps {
  state: GameState;
  items: Items | null;
}

export function Skills({ state, items }: SkillsProps) {
  const skills = useSupportedSkills();
  const [selected, setSelected] = useState<GameId | null>(null);
  const [metric, setMetric] = useState<SkillMetric>("xpPerHour");
  const [opened, setOpened] = useState<{ recipe: GameId; metric: SkillMetric } | null>(null);
  const running = skills.find((id) => id === state.activeAction?.entity);
  const skill = selected ?? running ?? skills[0] ?? null;
  const { loaded, failure } = useSkillAdvice(state, skill, metric);

  const measurementOf = (recipe: GameId) =>
    loaded?.measurements.find((entry) => entry.recipe === recipe) ?? null;
  const open = (recipe: GameId, metric: SkillMetric) => setOpened({ recipe, metric });
  const detail =
    opened &&
    loaded &&
    [...loaded.advice.actions, ...loaded.advice.upcoming].find(
      ({ recipe }) => recipe === opened.recipe,
    );

  return (
    <>
      {loaded && <Recommendation advice={loaded.advice} state={state} open={open} />}
      {!loaded && <h1>Skilly</h1>}
      <div className="row controls">
        <Choice<GameId>
          legend="Skill"
          options={skills.map((id) => [id, nameFromId(id)])}
          value={skill}
          onChange={setSelected}
        />
        <Choice<SkillMetric>
          legend="Co chceš získat"
          options={Object.entries(METRICS) as [SkillMetric, string][]}
          value={metric}
          onChange={setMetric}
        />
      </div>
      {!loaded && (
        <div aria-busy={!failure}>
          {failure ? <p>{failure.message}</p> : <div className="skeleton" />}
        </div>
      )}
      {loaded && (
        <>
          <Actions
            actions={loaded.advice.actions}
            items={items}
            running={state.activeAction?.recipe ?? null}
            measurementOf={measurementOf}
            open={open}
          />
          <p className="soft">
            Ve výpočtu můžou chybět: {loaded.advice.unreadSources.join(", ")}. Tyhle údaje rádce ze
            savu zatím nečte.
          </p>
          <Upcoming actions={loaded.advice.upcoming} items={items} />
        </>
      )}
      {detail && opened && (
        <Breakdown
          action={detail}
          metric={opened.metric}
          measurement={measurementOf(detail.recipe)}
          close={() => setOpened(null)}
        />
      )}
    </>
  );
}

type Open = (recipe: GameId, metric: SkillMetric) => void;

function Recommendation({
  advice,
  state,
  open,
}: {
  advice: SkillAdvice;
  state: GameState;
  open: Open;
}) {
  const { actions, metric, skill } = advice;
  // Hlavní rada musí být jistě dostupná a jít dělat pořád.
  const best = actions.find(
    ({ availability, consumedTool }) => availability === "met" && !consumedTool,
  );
  const value = best?.[metric];
  if (!best || !value) return <h1>{nameFromId(skill)}</h1>;

  const skillState = state.skills.find(({ id }) => id === skill);
  const progress = skillState && levelProgress(skillState);
  const running =
    state.activeAction?.entity === skill
      ? actions.find(({ recipe }) => recipe === state.activeAction?.recipe)
      : undefined;
  return (
    <div className="hero">
      <div>
        <h1>
          {VERBS[skill] ?? nameFromId(skill)} {best.name}
        </h1>
        <p>{reasonFor(best, running, metric)}</p>
        <div className="figures">
          <div>
            <b>{formatNumber(value.result)}</b>
            <span>{METRICS[metric]} za hodinu</span>
          </div>
          {progress && (
            <div>
              <b>{formatDuration((progress.remaining / best.xpPerHour.result) * 3_600_000)}</b>
              <span>do levelu {(skillState.level ?? 0) + 1}</span>
            </div>
          )}
        </div>
        <button type="button" className="outline" onClick={() => open(best.recipe, metric)}>
          Jak to vyšlo
        </button>
      </div>
      <img src={sceneFor(skill)} alt="" />
    </div>
  );
}

function reasonFor(best: ActionAdvice, running: ActionAdvice | undefined, metric: SkillMetric) {
  const unit = METRICS[metric];
  if (running?.recipe === best.recipe)
    return `Už to děláš. Víc ${unit} ti teď v tomhle skillu nic trvale nedá.`;
  const current = running?.[metric]?.result;
  const top = best[metric]?.result;
  const general = `Z toho, co můžeš dělat pořád, dá nejvíc ${unit}.`;
  if (!current || !top) return general;
  return `${general} O ${formatNumber((top / current - 1) * 100)} % víc než ${running.name}, co děláš teď.`;
}

function Choice<T extends string>({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: [T, string][];
  value: T | null;
  onChange(value: T): void;
}) {
  return (
    <fieldset className="segments">
      <legend className="hidden">{legend}</legend>
      {options.map(([key, label]) => (
        <button key={key} type="button" aria-pressed={key === value} onClick={() => onChange(key)}>
          {label}
        </button>
      ))}
    </fieldset>
  );
}

function Actions({
  actions,
  items,
  running,
  measurementOf,
  open,
}: {
  actions: ActionAdvice[];
  items: Items | null;
  running: GameId | null;
  measurementOf(recipe: GameId): Measurement | null;
  open: Open;
}) {
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">Akce</th>
          <th scope="col" className="number">
            XP za hodinu
          </th>
          <th scope="col" className="number">
            GP za hodinu
          </th>
        </tr>
      </thead>
      <tbody>
        {actions.map((action) => {
          const { recipe, name, availability, consumedTool, xpPerHour, gpPerHour } = action;
          const measured = measurementOf(recipe);
          return (
            <tr key={recipe} className={recipe === running ? "running" : undefined}>
              <td>
                {name}
                {recipe === running && <small>běží teď</small>}
                {consumedTool && (
                  <small>
                    spotřebovává {items?.[consumedTool]?.name ?? nameFromId(consumedTool)}
                  </small>
                )}
                {availability === "unknown" && <small>nevím, jestli je teď dostupné</small>}
              </td>
              <td className="number">
                <button type="button" className="link" onClick={() => open(recipe, "xpPerHour")}>
                  {formatNumber(xpPerHour.result)}
                </button>
                {xpPerHour.confidence !== "verified" && <small>odhad</small>}
                {measured && <small>naměřeno {formatNumber(measured.xpPerHour)}</small>}
              </td>
              <td className="number">
                {gpPerHour ? (
                  <button type="button" className="link" onClick={() => open(recipe, "gpPerHour")}>
                    {formatNumber(gpPerHour.result)}
                  </button>
                ) : (
                  "–"
                )}
                {gpPerHour && gpPerHour.confidence !== "verified" && <small>odhad</small>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Upcoming({ actions, items }: { actions: ActionAdvice[]; items: Items | null }) {
  if (actions.length === 0) return null;
  return (
    <section>
      <h2>Zatím zamčené</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Akce</th>
            <th scope="col">Co ti chybí</th>
            <th scope="col" className="number">
              XP za hodinu
            </th>
          </tr>
        </thead>
        <tbody>
          {actions.map(({ recipe, name, requirements, xpPerHour }) => (
            <tr key={recipe}>
              <td>{name}</td>
              <td>
                {requirements
                  .filter(({ status }) => status !== "met")
                  .map(({ requirement }) => requirementText(requirement, items))
                  .join(", ")}
              </td>
              <td className="number">{formatNumber(xpPerHour.result)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function requirementText(requirement: Requirement, items: Items | null): string {
  switch (requirement.type) {
    case "level":
      return `level ${requirement.level} v ${nameFromId(requirement.skill)}`;
    case "toolEquipped":
      return `nasazený nástroj ${items?.[requirement.item]?.name ?? nameFromId(requirement.item)}`;
    case "shopPurchase":
      return `nákup ${nameFromId(requirement.purchase)} v obchodě`;
    case "masteryGuildRank":
      return `hodnost ${nameFromId(requirement.rank)}`;
    case "unsupported":
      return "podmínka, kterou rádce neumí ověřit";
  }
}
