import { useState } from "react";
import type {
  Explanation,
  PassiveAdvice,
  PassiveOption,
  PassivePlace,
} from "../contracts/advice.js";
import type { GameId, Quantity } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";
import { Bonuses, Panel } from "./Breakdown.js";
import { Busy } from "./Busy.js";
import {
  formatDecimal,
  formatDuration,
  formatNumber,
  levelProgress,
  nameFromId,
} from "./format.js";
import { requirementText } from "./requirement-text.js";
import { Choice } from "./Skills.js";
import type { Items } from "./use-character.js";
import { usePassiveAdvice } from "./use-skill-advice.js";

/** Kolik plodin jedné kategorie nebo zvířat ukázat, než si hráč řekne o všechny. */
const LIMIT = 5;
const FARMING: GameId = "MelvorBase:Farming";

const VISITS = [
  ["now", "Hned po dozrání"],
  ["4", "Po 4 h"],
  ["8", "Po 8 h"],
  ["24", "Jednou denně"],
] as const;
type Visit = (typeof VISITS)[number][0];

const STATUS: Record<PassivePlace["status"], string> = {
  empty: "prázdný",
  growing: "roste",
  ready: "čeká na sklizeň",
  child: "mládě",
  adult: "dospělé",
};

/** Farming a Ranching. Běží na pozadí, takže se nesrovnávají s ostatními akcemi. */
export function Passive({
  skill,
  state,
  items,
}: {
  skill: GameId;
  state: GameState;
  items: Items | null;
}) {
  const [visit, setVisit] = useState<Visit>("8");
  const [opened, setOpened] = useState<PassiveOption | null>(null);
  const farming = skill === FARMING;
  const hours = farming && visit !== "now" ? Number(visit) : null;
  const { advice, failure } = usePassiveAdvice(state, skill, hours);
  if (!advice) {
    return (
      <div aria-busy={!failure}>
        {failure ? <p>{failure.message}</p> : <Busy text="Počítám, co na pozadí poroste." />}
      </div>
    );
  }
  return (
    <>
      <Running advice={advice} state={state} farming={farming} />
      {farming && (
        <div className="row controls">
          <Choice<Visit>
            legend="Jak často sklízíš"
            options={VISITS.map(([key, label]) => [key, label])}
            value={visit}
            onChange={setVisit}
          />
        </div>
      )}
      {farming && (
        <p className="soft">
          Pořadí plodin závisí na tom, jak často sklízíš. Dozrálá úroda čeká a záhon mezitím nic
          nedává.
        </p>
      )}
      {advice.groups.map((group) => (
        <Options key={group.id} group={group} farming={farming} items={items} open={setOpened} />
      ))}
      <p className="soft">Rádce zatím nepočítá s tímhle: {advice.unreadSources.join(", ")}.</p>
      {opened && (
        <Detail option={opened} farming={farming} items={items} close={() => setOpened(null)} />
      )}
    </>
  );
}

function Running({
  advice,
  state,
  farming,
}: {
  advice: PassiveAdvice;
  state: GameState;
  farming: boolean;
}) {
  const { running, runningXpPerHour, skill } = advice;
  const own = state.skills.find(({ id }) => id === skill);
  const progress = own && levelProgress(own);
  const waiting = running.filter(({ status }) => status === "ready" || status === "empty");
  return (
    <section>
      <h2>Co běží na pozadí</h2>
      {running.length === 0 && (
        <p>{farming ? "Zatím nemáš žádný záhon." : "Zatím nemáš žádná zvířata."}</p>
      )}
      {runningXpPerHour > 0 && (
        <p>
          Dává to <b>{formatNumber(runningXpPerHour)}</b> XP za hodinu
          {progress &&
            own &&
            `, takže level ${(own.level ?? 0) + 1} přijde asi za ${formatDuration(
              (progress.remaining / runningXpPerHour) * 3_600_000,
            )}`}
          .
        </p>
      )}
      {waiting.length > 0 && (
        <p>
          <strong>Čeká na tebe:</strong>{" "}
          {waiting.map(({ name, status }) => `${name} (${STATUS[status]})`).join(", ")}.
        </p>
      )}
      {running.length > 0 && (
        <table>
          <thead>
            <tr>
              <th scope="col">{farming ? "Záhon" : "Zvíře"}</th>
              <th scope="col">Stav</th>
              <th scope="col" className="number">
                {farming ? "Dozraje" : "Počet"}
              </th>
            </tr>
          </thead>
          <tbody>
            {running.map(({ id, name, content, status, count, readyAt }) => (
              <tr key={`${id} ${status}`}>
                <td>
                  {name}
                  {content && <small>{content}</small>}
                </td>
                <td>{STATUS[status]}</td>
                <td className="number">{farming ? readyText(readyAt) : formatNumber(count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Čas ze savu může být už pryč, úroda pak čeká. */
function readyText(readyAt: string | null): string {
  if (!readyAt) return "–";
  const left = Date.parse(readyAt) - Date.now();
  return left > 0 ? `za ${formatDuration(left)}` : "už dozrálo";
}

function Options({
  group,
  farming,
  items,
  open,
}: {
  group: PassiveAdvice["groups"][number];
  farming: boolean;
  items: Items | null;
  open(option: PassiveOption): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { name, slots, options } = group;
  const visible = expanded ? options : options.slice(0, LIMIT);
  return (
    <section>
      <h2>{name}</h2>
      {farming && (
        <p className="soft">{slots > 0 ? `Máš záhonů: ${slots}.` : "Žádný záhon zatím nemáš."}</p>
      )}
      <table>
        <thead>
          <tr>
            <th scope="col">{farming ? "Plodina" : "Zvíře"}</th>
            <th scope="col" className="number">
              {farming ? "XP za hodinu na záhon" : "XP za hodinu na kus"}
            </th>
            {!farming && (
              <th scope="col" className="number">
                XP za hodinu na ohradu
              </th>
            )}
            <th scope="col" className="number">
              GP za hodinu
            </th>
          </tr>
        </thead>
        <tbody>
          {visible.map((option) => (
            <tr key={option.id}>
              <td>
                {option.name}
                <small>
                  {farming ? "roste" : "dospěje za"} {formatDuration(option.growMs)}
                </small>
                {option.price.length > 0 && <small>stojí {priceText(option.price)}</small>}
                {option.availability !== "met" && (
                  <small>
                    {option.requirements
                      .filter(({ status }) => status !== "met")
                      .map(({ requirement }) => requirementText(requirement, items))
                      .join(", ")}
                  </small>
                )}
              </td>
              <td className="number">
                <button type="button" className="link" onClick={() => open(option)}>
                  {formatDecimal(option.xpPerHour.result)}
                </button>
              </td>
              {!farming && (
                <td className="number">
                  {option.capacity === null
                    ? "–"
                    : formatNumber(option.xpPerHour.result * option.capacity)}
                  {option.capacity !== null && <small>pojme {option.capacity}</small>}
                </td>
              )}
              <td className="number">
                {option.gpPerHour ? formatNumber(option.gpPerHour.result) : "–"}
                {option.gpPerHour && <small>odhad</small>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {visible.length < options.length && (
        <button type="button" className="outline more" onClick={() => setExpanded(true)}>
          Ukázat všech {options.length}
        </button>
      )}
    </section>
  );
}

function Detail({
  option,
  farming,
  items,
  close,
}: {
  option: PassiveOption;
  farming: boolean;
  items: Items | null;
  close(): void;
}) {
  const { name, xpPerHour, gpPerHour, products, costs, growMs, lifespanMs, price } = option;
  const rows: [string, string][] = [
    [farming ? "Roste" : "Dospěje za", formatDuration(growMs)],
    ...(lifespanMs ? [["Žije", formatDuration(lifespanMs)] as [string, string]] : []),
    ["Základ XP", formatDecimal(xpPerHour.base)],
    [farming ? "Jedna sklizeň dá" : "Za hodinu dá", quantities(products, items) || "nic"],
    [farming ? "Osivo" : "Krmení za hodinu", quantities(costs, items) || "nic"],
    ...(price.length > 0 ? [["Cena", priceText(price)] as [string, string]] : []),
  ];
  return (
    <Panel title={name} close={close}>
      <p className="total">
        <b>{formatDecimal(xpPerHour.result)}</b> XP za hodinu
      </p>
      <p>
        {farming
          ? "XP sedí na historii savů přesně, úroda s odchylkou do několika procent. Počítá se se zálivkou a bez hnojiva."
          : "XP sedí na historii savů. Je to průměr za celý život zvířete, mládě dává polovinu."}
      </p>
      <dl>
        {rows.map(([label, value]) => (
          <div className="pair" key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <Bonuses {...joined(xpPerHour, gpPerHour)} />
    </Panel>
  );
}

/** Bonusy na XP a na úrodu dohromady, každý jednou. */
function joined(xp: Explanation, gp: Explanation | null) {
  const applied = new Map(
    [...xp.applied, ...(gp?.applied ?? [])].map((bonus) => [JSON.stringify(bonus), bonus]),
  );
  return {
    applied: [...applied.values()],
    notApplied: [...xp.notApplied, ...(gp?.notApplied ?? [])],
  };
}

const quantities = (list: readonly Quantity[], items: Items | null): string =>
  list
    .map(({ id, quantity }) => `${formatDecimal(quantity)}× ${items?.[id]?.name ?? nameFromId(id)}`)
    .join(", ");

const priceText = (price: readonly Quantity[]): string =>
  price.map(({ id, quantity }) => `${formatNumber(quantity)} ${nameFromId(id)}`).join(", ");
