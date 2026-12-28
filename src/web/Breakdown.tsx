import { type ReactNode, useEffect, useRef } from "react";
import type { ActionAdvice, Explanation, Measurement, SkillMetric } from "../contracts/advice.js";
import { statLabel } from "../engine/stat-labels.js";
import { formatBonus, formatDecimal, formatDuration, formatNumber } from "./format.js";

interface BreakdownProps {
  action: ActionAdvice;
  metric: SkillMetric;
  measurement: Measurement | null;
  close(): void;
}

/** Boční panel s postupem, jak číslo vzniklo. */
export function Breakdown({ action, metric, measurement, close }: BreakdownProps) {
  const explanation = action[metric];
  if (!explanation) return null;
  const { confidence, base, applied, notApplied, result } = explanation;
  const correction = metric === "xpPerHour" ? action.correction : null;
  const unit = metric === "xpPerHour" ? "XP" : "GP";
  const perHour = 3_600_000 / action.msPerCompletion;
  return (
    <Panel title={action.name} close={close}>
      <p className="total">
        <b>{formatNumber(result)}</b> {unit} za hodinu
      </p>
      <p>
        {confidence === "verified" ? (
          <>
            <strong className="good">Ověřeno.</strong> Vzorec sedí se skutečným postupem z historie
            savů.
          </>
        ) : (
          <>
            <strong>Odhad.</strong> Skutečné číslo se může lišit.
          </>
        )}
      </p>
      <h3>Výpočet</h3>
      <dl>
        <div className="pair">
          <dt>Jedno dokončení trvá průměrně</dt>
          <dd>{formatDecimal(action.msPerCompletion / 1000)} s</dd>
        </div>
        <div className="pair">
          <dt>Za hodinu jich stihneš</dt>
          <dd>{formatDecimal(perHour)}</dd>
        </div>
        {action.successChance < 1 && (
          <div className="pair">
            <dt>Šance na úspěch</dt>
            <dd>{formatDecimal(action.successChance * 100)} %</dd>
          </div>
        )}
        <div className="pair">
          <dt>Základ za jedno dokončení</dt>
          <dd>
            {formatDecimal(base)} {unit}
          </dd>
        </div>
        <div className="pair">
          <dt>Průměrně za jedno dokončení</dt>
          <dd>
            {formatDecimal(result / perHour)} {unit}
          </dd>
        </div>
      </dl>
      {correction && (
        <>
          <h3>Oprava podle měření</h3>
          <p>
            Samotný výpočet dává {formatNumber(correction.computed)} XP za hodinu. Rádce ho upravil
            o {formatBonus("correction", correction.factor - 1)}, protože{" "}
            {correction.recipe
              ? "tahle akce ve skutečnosti běží jinak"
              : "se stejným směrem liší víc akcí tohohle skillu"}
            . Vychází to z {formatNumber(correction.completions)} dokončených akcí.
          </p>
        </>
      )}
      <Bonuses applied={applied} notApplied={notApplied} />
      {metric === "xpPerHour" && (
        <>
          <h3>Skutečná rychlost</h3>
          {measurement ? (
            <p>
              Naměřeno {formatNumber(measurement.xpPerHour)} XP za hodinu z{" "}
              {formatDuration(measurement.durationMs)} hraní ({measurement.samples} uložení). Krátké
              měření hodně kolísá.
            </p>
          ) : (
            <p>Zatím nezměřená. Změří se, když akci pustíš a rádce u toho poběží.</p>
          )}
        </>
      )}
    </Panel>
  );
}

/** Panel u pravého okraje, který jde zavřít i klávesou Esc. */
export function Panel({
  title,
  close,
  children,
}: {
  title: string;
  close(): void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog ref={dialog} className="panel" aria-labelledby="breakdown" onClose={close}>
      <form method="dialog">
        <button type="submit" className="outline">
          Zavřít
        </button>
      </form>
      <h2 id="breakdown">{title}</h2>
      {children}
    </dialog>
  );
}

export function Bonuses({ applied, notApplied }: Pick<Explanation, "applied" | "notApplied">) {
  return (
    <>
      <h3>Započítané bonusy</h3>
      {applied.length === 0 ? (
        <p>Žádné.</p>
      ) : (
        <dl>
          {applied.map(({ source, stat, value }) => (
            <div className="pair" key={`${source} ${stat} ${value}`}>
              <dt>
                {source}
                <small>{statLabel(stat)}</small>
              </dt>
              <dd>{formatBonus(stat, value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {notApplied.length > 0 && (
        <>
          <h3>Nezapočítané</h3>
          <ul>
            {[...new Set(notApplied.map(({ source, reason }) => `${source}: ${reason}`))].map(
              (text) => (
                <li key={text}>{text}</li>
              ),
            )}
          </ul>
        </>
      )}
    </>
  );
}
