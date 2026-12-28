import { useState } from "react";
import type {
  ActionAdvice,
  Measurement,
  SkillAdvice,
  SkillMetric,
  Supplies,
} from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { Requirement } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { actionTitle } from "./action-title.js";
import { Breakdown } from "./Breakdown.js";
import { formatDuration, formatNumber, levelProgress, nameFromId } from "./format.js";
import { sceneFor } from "./scenes.js";
import type { Items } from "./use-character.js";
import { useSkillAdvice, useSkillCoverage } from "./use-skill-advice.js";

/** Kolik zamčených akcí ukázat, než si hráč řekne o všechny. */
const UPCOMING_LIMIT = 8;

const METRICS: Record<SkillMetric, string> = { xpPerHour: "XP", gpPerHour: "GP" };

interface SkillsProps {
  state: GameState;
  items: Items | null;
}

export function Skills({ state, items }: SkillsProps) {
  const { supported, unsupported } = useSkillCoverage();
  const [selected, setSelected] = useState<GameId | null>(null);
  const [metric, setMetric] = useState<SkillMetric>("xpPerHour");
  const [onlySupplied, setOnlySupplied] = useState(true);
  const [opened, setOpened] = useState<{ recipe: GameId; metric: SkillMetric } | null>(null);
  const known = [...supported, ...unsupported.map((entry) => entry.skill)];
  const running = known.find((id) => id === state.activeAction?.entity);
  const skill = selected ?? running ?? supported[0] ?? null;
  const missingModel = unsupported.find((entry) => entry.skill === skill)?.reason;
  const { loaded, failure } = useSkillAdvice(state, missingModel ? null : skill, metric);

  const measurementOf = (recipe: GameId) =>
    loaded?.measurements.find((entry) => entry.recipe === recipe) ?? null;
  const open = (recipe: GameId, metric: SkillMetric) => setOpened({ recipe, metric });
  const detail =
    opened &&
    loaded &&
    [...loaded.advice.actions, ...loaded.advice.upcoming].find(
      ({ recipe }) => recipe === opened.recipe,
    );

  const actions = loaded?.advice.actions ?? [];
  const crafted = actions.some(({ supplies }) => supplies);
  const visible = actions.filter(
    ({ supplies }) => !onlySupplied || !supplies || supplies.missing.length === 0,
  );

  return (
    <>
      {loaded && <Recommendation advice={loaded.advice} state={state} open={open} />}
      {!loaded && <h1>{skill ? nameFromId(skill) : "Skilly"}</h1>}
      <div className="row controls">
        <label htmlFor="skill">
          Skill
          <select
            id="skill"
            value={skill ?? ""}
            onChange={(event) => setSelected(event.target.value as GameId)}
          >
            <SkillOptions skills={supported} />
            <optgroup label="Zatím bez výpočtu">
              <SkillOptions skills={unsupported.map((entry) => entry.skill)} />
            </optgroup>
          </select>
        </label>
        {!missingModel && (
          <Choice<SkillMetric>
            legend="Co chceš získat"
            options={Object.entries(METRICS) as [SkillMetric, string][]}
            value={metric}
            onChange={setMetric}
          />
        )}
      </div>
      {missingModel && <p>{missingModel}</p>}
      {!loaded && !missingModel && (
        <div aria-busy={!failure}>
          {failure ? <p>{failure.message}</p> : <div className="skeleton" />}
        </div>
      )}
      {loaded && (
        <>
          {crafted && (
            <label className="check">
              <input
                type="checkbox"
                checked={onlySupplied}
                onChange={(event) => setOnlySupplied(event.target.checked)}
              />
              Jen to, na co mám suroviny
            </label>
          )}
          <Actions
            actions={visible}
            items={items}
            running={state.activeAction?.recipe ?? null}
            measurementOf={measurementOf}
            open={open}
          />
          <p className="soft">
            Rádce zatím nepočítá s tímhle: {loaded.advice.unreadSources.join(", ")}.
          </p>
          {loaded.advice.withoutModel.length > 0 && (
            <p className="soft">
              Tyhle akce spočítat neumí: {loaded.advice.withoutModel.join(", ")}.
            </p>
          )}
          <Upcoming key={skill} actions={loaded.advice.upcoming} items={items} />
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

function SkillOptions({ skills }: { skills: GameId[] }) {
  return skills.map((id) => (
    <option key={id} value={id}>
      {nameFromId(id)}
    </option>
  ));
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
  const best = actions.find(({ recipe }) => recipe === advice.recommended);
  const value = best?.[metric];
  if (!best || !value) {
    return (
      <>
        <h1>{nameFromId(skill)}</h1>
        <p>Teď tu není nic, co by se vyplatilo a na co máš suroviny aspoň na 10 minut.</p>
      </>
    );
  }

  const skillState = state.skills.find(({ id }) => id === skill);
  const progress = skillState && levelProgress(skillState);
  const untilLevel = progress && (progress.remaining / best.xpPerHour.result) * 3_600_000;
  const running =
    state.activeAction?.entity === skill
      ? actions.find(({ recipe }) => recipe === state.activeAction?.recipe)
      : undefined;
  return (
    <div className="hero">
      <div>
        <h1>{actionTitle(best)}</h1>
        <p>{reasonFor(best, running, metric)}</p>
        <div className="figures">
          <div>
            <b>{formatNumber(value.result)}</b>
            <span>{METRICS[metric]} za hodinu</span>
          </div>
          {skillState && untilLevel && (
            <div>
              <b>{formatDuration(untilLevel)}</b>
              <span>do levelu {(skillState.level ?? 0) + 1}</span>
            </div>
          )}
          {best.supplies && (
            <div>
              <b>{formatDuration(best.supplies.lastsForMs)}</b>
              <span>vystačí suroviny</span>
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
  const general = best.supplies
    ? `Z toho, na co máš suroviny aspoň na 10 minut, dá nejvíc ${unit}.`
    : `Z toho, co můžeš dělat pořád, dá nejvíc ${unit}.`;
  if (!current || !top || current < 0) return general;
  return `${general} O ${formatNumber((top / current - 1) * 100)} % víc než ${running.name}, co děláš teď.`;
}

export function Choice<T extends string>({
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
  if (actions.length === 0) return <p>Na žádnou odemčenou akci teď nemáš suroviny.</p>;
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
          const { recipe, name, availability, consumedTool, risky, supplies } = action;
          const { xpPerHour, gpPerHour } = action;
          const measured = measurementOf(recipe);
          return (
            <tr key={recipe} className={recipe === running ? "running" : undefined}>
              <td>
                {name}
                {recipe === running && <small>běží teď</small>}
                {supplies && <small>{suppliesText(supplies, items)}</small>}
                {consumedTool && (
                  <small>
                    spotřebovává {items?.[consumedTool]?.name ?? nameFromId(consumedTool)}
                  </small>
                )}
                {risky && <small>nejspíš budeš padat</small>}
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

function suppliesText({ missing, lastsForMs }: Supplies, items: Items | null): string {
  if (missing.length === 0) return `suroviny na ${formatDuration(lastsForMs)}`;
  const list = missing.map(
    ({ id, quantity }) => `${formatNumber(quantity)}× ${items?.[id]?.name ?? nameFromId(id)}`,
  );
  return `chybí ${list.join(", ")}`;
}

function Upcoming({ actions, items }: { actions: ActionAdvice[]; items: Items | null }) {
  const [expanded, setExpanded] = useState(false);
  if (actions.length === 0) return null;
  const visible = expanded ? actions : actions.slice(0, UPCOMING_LIMIT);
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
          {visible.map(({ recipe, name, requirements, xpPerHour }) => (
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
      {visible.length < actions.length && (
        <button type="button" className="outline more" onClick={() => setExpanded(true)}>
          Ukázat všech {actions.length}
        </button>
      )}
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
    case "statistic":
      return requirement.object
        ? `${formatNumber(requirement.value)}× ${items?.[requirement.object]?.name ?? nameFromId(requirement.object)}`
        : nameFromId(requirement.statistic);
    case "anyOf":
      return requirement.options.map((option) => requirementText(option, items)).join(" nebo ");
    case "questComplete":
      return `dokončený quest ${nameFromId(requirement.quest)}`;
    case "questStepActive":
      return `jde jen během questu ${nameFromId(requirement.quest)}, krok ${requirement.step + 1}`;
    case "techniqueLevel":
      return `technika ${nameFromId(requirement.technique)} na ${requirement.level}`;
    case "itemEquipped":
      return `nasazený předmět ${items?.[requirement.item]?.name ?? nameFromId(requirement.item)}`;
    case "unsupported":
      return "podmínka, kterou rádce neumí ověřit";
  }
}
