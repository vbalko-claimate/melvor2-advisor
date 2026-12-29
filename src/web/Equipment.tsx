import { useState } from "react";
import type {
  EnemyAdvice,
  EnemyGoal,
  EnemyReport,
  GearAdvice,
  GearCheck,
  IdleCheck,
  UpgradeAdvice,
  UpgradeReport,
} from "../contracts/advice.js";
import type { EnemySummary } from "../contracts/api.js";
import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";
import type { ApiFailure } from "./api.js";
import { Busy } from "./Busy.js";
import { FightBreakdown } from "./FightBreakdown.js";
import { formatDecimal, formatDuration, formatNumber, nameFromId } from "./format.js";
import { FilterSelect, Picker, SearchField } from "./Picker.js";
import { Choice } from "./Skills.js";
import { matches } from "./search.js";
import type { Items } from "./use-character.js";
import { IN_DUNGEON, toOption, useCombat, useEnemies, useSnapshot } from "./use-combat.js";
import { usePlanner } from "./use-goal.js";

type GoalType = EnemyGoal["type"];
type NameOf = (id: GameId) => string;

const GOALS: [GoalType, string][] = [
  ["xp", "XP"],
  ["gp", "GP"],
  ["slayerTask", "Slayer úkol"],
  ["drop", "Předmět"],
];
/** Kolik řádků ukázat, než si hráč řekne o všechny. */
const LIST_LIMIT = 8;

const SOURCES: Record<UpgradeAdvice["source"]["type"], string> = {
  craft: "Výroba",
  shop: "Obchod",
  upgrade: "Vylepšení",
  drop: "Kořist",
};

/** Souboj z obrazovky Teď. */
export interface SuggestedFight {
  enemy: GameId;
  style: GameId;
}

/** S kým bojovat, co si na něj vzít a co si pořídit. */
export function Equipment({
  state,
  items,
  suggested,
}: {
  state: GameState;
  items: Items | null;
  /** Vybraný už při otevření. */
  suggested: SuggestedFight | null;
}) {
  const enemies = useEnemies();
  const { snapshot, outdated, refresh } = useSnapshot(state);
  const [goal, setGoal] = useState<GoalType>("xp");
  const [item, setItem] = useState<GameId | null>(null);
  const [picked, setPicked] = useState(suggested?.enemy ?? null);

  const names = new Map(enemies.map(({ id, name }) => [id, name]));
  const areas = new Map(enemies.map(({ id, area }) => [id, area]));
  const nameOf: NameOf = (id) => items?.[id]?.name ?? names.get(id) ?? nameFromId(id);
  const { characterId } = state;
  const plan = usePlanner(characterId);
  const query = goal !== "drop" ? { goal } : item && { goal, item };
  const list = useCombat("/api/advice/enemies", characterId, snapshot, query || null);
  const enemy = picked ?? list.data?.recommended[0]?.enemy ?? list.data?.risky[0]?.enemy ?? null;
  const gear = useCombat("/api/advice/gear", characterId, snapshot, enemy && { enemy });
  const upgrades = useCombat("/api/advice/upgrades", characterId, snapshot, enemy && { enemy });

  const pick = (id: GameId) => {
    setPicked(id);
    window.scrollTo(0, 0);
  };
  const changeGoal = (next: GoalType) => {
    setGoal(next);
    setPicked(null);
  };

  return (
    <>
      {enemy && gear.data && (
        <Gear
          key={enemy}
          check={gear.data}
          enemy={nameOf(enemy)}
          nameOf={nameOf}
          plan={() => plan({ type: "enemy", enemy })}
          preferred={enemy === suggested?.enemy ? suggested.style : null}
        />
      )}
      {!(enemy && gear.data) && (
        <>
          <h1>{enemy ? `Co si vzít na ${nameOf(enemy)}` : "S kým bojovat"}</h1>
          {enemy && <Loading key={enemy} failure={gear.failure} text="Zkouším sestavy." />}
        </>
      )}

      <section>
        <h2>S kým bojovat</h2>
        <div className="row controls">
          <Choice legend="Kvůli čemu bojovat" options={GOALS} value={goal} onChange={changeGoal} />
          {goal === "drop" && (
            <DropSelect
              enemies={enemies}
              nameOf={nameOf}
              value={item}
              onChange={(next) => {
                setItem(next);
                setPicked(null);
              }}
            />
          )}
          <Picker
            label="Nepřítel"
            options={enemies.map(toOption)}
            value={enemy}
            onChange={pick}
            filter={{ label: "Oblast", none: IN_DUNGEON }}
          />
          {outdated && (
            <button type="button" className="outline" onClick={refresh}>
              Přepočítat podle nového savu
            </button>
          )}
        </div>
        {!query && <p>Vyber předmět, který chceš získat.</p>}
        {query && !list.data && (
          <Loading
            key={goal}
            failure={list.failure}
            text="Porovnávám nepřátele, trvá to pár vteřin."
          />
        )}
        {list.data && (
          <Enemies
            report={list.data}
            chosen={enemy}
            nameOf={nameOf}
            areaOf={(id) => areas.get(id) ?? null}
            pick={pick}
          />
        )}
      </section>

      {enemy && (
        <section>
          <h2>Co si pořídit na {nameOf(enemy)}</h2>
          {upgrades.data ? (
            <Upgrades key={enemy} report={upgrades.data} nameOf={nameOf} />
          ) : (
            <Loading
              key={enemy}
              failure={upgrades.failure}
              text="Zkouším kusy, které ještě nemáš."
            />
          )}
        </section>
      )}
    </>
  );
}

function Loading({ failure, text }: { failure: ApiFailure | null; text: string }) {
  if (failure) return <p>{failure.message}</p>;
  return (
    <div aria-busy="true">
      <Busy text={text} />
    </div>
  );
}

function DropSelect({
  enemies,
  nameOf,
  value,
  onChange,
}: {
  enemies: EnemySummary[];
  nameOf: NameOf;
  value: GameId | null;
  onChange(item: GameId): void;
}) {
  const drops = [...new Set(enemies.flatMap((enemy) => enemy.drops))]
    .map((id) => ({ id, name: nameOf(id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return <Picker label="Co má padnout" options={drops} value={value} onChange={onChange} />;
}

function Gear({
  check,
  enemy,
  nameOf,
  preferred,
  plan,
}: {
  check: GearCheck;
  enemy: string;
  nameOf: NameOf;
  /** Styl, který se má ukázat první. Null nechá výběr na výpočtu. */
  preferred: GameId | null;
  plan(): void;
}) {
  const known = check.styles.some(({ style }) => style === preferred);
  const [selected, setSelected] = useState(known ? preferred : null);
  const [opened, setOpened] = useState(false);
  const { styles, idle, recommended, current, unavailable, locked } = check;
  const style = selected ?? recommended ?? styles[0]?.style;
  const gear = styles.find((entry) => entry.style === style);
  const checked = idle.find((entry) => entry.style === style);
  if (!gear || !checked) {
    return (
      <>
        <h1>{enemy} je zatím moc silný</h1>
        {locked && <p>{locked}</p>}
        <PlanButton plan={plan} />
        <Unavailable list={unavailable} />
      </>
    );
  }
  const { fight, supplies } = gear;
  const before = current?.fight.winnable ? current.fight : null;
  const experience = fight.experiencePerHour.reduce((sum, { value }) => sum + value, 0);
  const oldExperience = before?.experiencePerHour.reduce((sum, { value }) => sum + value, 0);
  return (
    <div className="gear">
      <h1>{headline(check, gear, checked, enemy)}</h1>
      {styles.length > 1 && (
        <Choice<GameId>
          legend="Styl boje"
          options={styles.map((entry) => [entry.style, nameFromId(entry.style)])}
          value={gear.style}
          onChange={setSelected}
        />
      )}
      {locked && (
        <p>
          <span className="bad">Teď se k němu nedostaneš.</span> {locked}
        </p>
      )}
      <Verdict gear={gear} check={checked} />
      {(locked || gear.safety === "unsafe") && <PlanButton plan={plan} />}
      <div className="figures">
        <Figure
          value={formatNumber(fight.killsPerHour)}
          label="zabití za hodinu"
          before={before && formatNumber(before.killsPerHour)}
        />
        <Figure
          value={formatNumber(experience)}
          label="bojových XP za hodinu"
          before={oldExperience === undefined ? null : formatNumber(oldExperience)}
        />
        <Figure
          value={`${formatDecimal(fight.survivalChance * 100)} %`}
          label="přežití bez jídla"
          before={before && `${formatDecimal(before.survivalChance * 100)} %`}
        />
        <Figure
          value={formatNumber(fight.hardestHitTaken)}
          label={`nejtvrdší zásah z ${formatNumber(fight.player.maxHitpoints)} HP`}
          before={before && formatNumber(before.hardestHitTaken)}
        />
        {checked.food && (
          <Figure
            value={formatDuration(checked.food.lastsForMs)}
            label={`vystačí ${nameOf(checked.food.item)}`}
          />
        )}
        {supplies && (
          <Figure
            value={formatDuration(supplies.lastsForMs)}
            label={`vystačí ${nameOf(supplies.item)}`}
          />
        )}
      </div>
      <p>
        Postoj {nameFromId(fight.player.stance)}
        {fight.spell && `, kouzlo ${nameOf(fight.spell)}`}. Všechna čísla jsou odhad.
        {!gear.exhaustive && " Kombinací je moc, některé jsem kvůli času nezkoušel."}
      </p>
      <Slots gear={gear} nameOf={nameOf} />
      <button type="button" className="outline" onClick={() => setOpened(true)}>
        Jak to vyšlo
      </button>
      <Unavailable list={unavailable} />
      {opened && (
        <FightBreakdown
          title={`${enemy}, ${nameFromId(gear.style)}`}
          fight={fight}
          close={() => setOpened(false)}
        />
      )}
    </div>
  );
}

function PlanButton({ plan }: { plan(): void }) {
  return (
    <button type="button" className="outline" onClick={plan}>
      Naplánovat, jak na něj
    </button>
  );
}

function headline(
  { recommended, styles }: GearCheck,
  { style }: GearAdvice,
  { risks }: IdleCheck,
  enemy: string,
): string {
  if (risks.length === 0) return `Na ${enemy} vezmi ${nameFromId(style)}`;
  if (recommended) return `${nameFromId(style)} na ${enemy} není bezpečný`;
  if (styles.every(({ safety }) => safety === "unsafe")) return `${enemy} je zatím moc silný`;
  return `Na ${enemy} nechoď bez dozoru`;
}

function Verdict({ gear, check }: { gear: GearAdvice; check: IdleCheck }) {
  if (check.risks.length === 0) {
    return (
      <p>
        <span className="good">Bezpečné.</span> S touhle sestavou můžeš bojovat i bez dozoru.
      </p>
    );
  }
  return (
    <div>
      <p>
        <span className="bad">{gear.safety === "unsafe" ? "Nebezpečné." : "Riskantní."}</span> Bez
        dozoru to nenechávej:
      </p>
      <ul className="plain">
        {check.risks.map((risk) => (
          <li key={risk}>{risk}</li>
        ))}
      </ul>
    </div>
  );
}

function Figure({
  value,
  label,
  before = null,
}: {
  value: string;
  label: string;
  before?: string | null;
}) {
  return (
    <div>
      <b>{value}</b>
      <span>{label}</span>
      {before !== null && <small>{before === value ? "stejně jako teď" : `teď ${before}`}</small>}
    </div>
  );
}

function Slots({ gear, nameOf }: { gear: GearAdvice; nameOf: NameOf }) {
  const changes = new Map(gear.changes.map((change) => [change.slot, change]));
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">Slot</th>
          <th scope="col">Teď</th>
          <th scope="col">Doporučeno</th>
        </tr>
      </thead>
      <tbody>
        {gear.equipment.map(({ slot, item, occupiedByOtherSlot }) => {
          const change = changes.get(slot);
          const from = change ? change.from : item;
          return (
            <tr key={slot} className={change ? "running" : undefined}>
              <td>{nameFromId(slot)}</td>
              <td className={from ? undefined : "soft"}>{from ? nameOf(from) : "prázdný"}</td>
              <td className={change ? undefined : "soft"}>
                {!change && "beze změny"}
                {change && occupiedByOtherSlot && "obsazený zbraní"}
                {change && !occupiedByOtherSlot && (
                  <strong>{item ? nameOf(item) : "nech prázdný"}</strong>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Unavailable({ list }: { list: GearCheck["unavailable"] }) {
  return list.map(({ style, reason }) => (
    <p key={style} className="soft">
      {nameFromId(style)}: {reason}
    </p>
  ));
}

function Enemies({
  report,
  chosen,
  nameOf,
  areaOf,
  pick,
}: {
  report: EnemyReport;
  chosen: GameId | null;
  nameOf: NameOf;
  areaOf(enemy: GameId): string | null;
  pick(enemy: GameId): void;
}) {
  const [query, setQuery] = useState("");
  const [style, setStyle] = useState("");
  const { goal } = report;
  const all = [...report.recommended, ...report.risky];
  const styles = [...new Set(all.map(({ gear }) => gear.style))];
  const chosenStyle = styles.find((id) => id === style);
  const isFiltered = query.trim() !== "" || chosenStyle !== undefined;
  const isNamed = (enemy: GameId) => matches(query, nameOf(enemy), areaOf(enemy));
  const fits = ({ enemy, gear }: EnemyAdvice) =>
    isNamed(enemy) && (!chosenStyle || gear.style === chosenStyle);
  const recommended = report.recommended.filter(fits);
  const risky = report.risky.filter(fits);
  const unavailable = report.unavailable.filter(({ enemy }) => isNamed(enemy));
  const found = all.length > 0;
  if (goal.type === "slayerTask" && !found && report.unavailable.length === 0) {
    return <p>Teď nemáš žádný rozdělaný slayer úkol.</p>;
  }
  return (
    <>
      {all.length + report.unavailable.length > LIST_LIMIT && (
        <div className="row controls">
          <SearchField label="Hledat nepřítele nebo oblast" value={query} onChange={setQuery} />
          <FilterSelect
            label="Styl"
            options={styles.map((id) => [id, nameFromId(id)])}
            value={chosenStyle ?? ""}
            onChange={setStyle}
          />
        </div>
      )}
      {isFiltered && recommended.length + risky.length === 0 && (
        <p>Žádný nepřítel, se kterým teď jde bojovat, filtru neodpovídá.</p>
      )}
      {report.recommended.length === 0 && (
        <p>K tomuhle cíli teď nemáš nepřítele, se kterým by šlo bezpečně bojovat bez dozoru.</p>
      )}
      {recommended.length > 0 && (
        <EnemyTable
          key={`good ${goal.type}`}
          title="Bezpečně i bez dozoru"
          showAll={isFiltered}
          goal={goal}
          list={recommended}
          chosen={chosen}
          nameOf={nameOf}
          pick={pick}
        />
      )}
      {risky.length > 0 && (
        <EnemyTable
          key={`risky ${goal.type}`}
          title="Jen s dozorem"
          showAll={isFiltered}
          goal={goal}
          list={risky}
          chosen={chosen}
          nameOf={nameOf}
          pick={pick}
        />
      )}
      {found && (
        <p className="soft note">
          Seznam vychází z rychlejšího hledání, po výběru nepřítele můžou čísla vyjít o něco líp.
        </p>
      )}
      {unavailable.length > 0 && (
        <details>
          <summary>Teď nejde ({unavailable.length})</summary>
          <ul className="plain">
            {unavailable.map(({ enemy, reason }) => (
              <li key={enemy}>
                {nameOf(enemy)}: {reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function valueText({ type }: EnemyGoal, { valuePerHour, estimatedMs, task }: EnemyAdvice): string {
  switch (type) {
    case "xp":
      return `${formatNumber(valuePerHour)} XP za hodinu`;
    case "gp":
      return `${formatNumber(valuePerHour)} GP za hodinu`;
    case "slayerTask":
      return `zbývá ${formatNumber(task ? task.total - task.killed : 0)}, asi ${formatDuration(estimatedMs ?? 0)}`;
    case "drop":
      return `průměrně jeden za ${formatDuration(estimatedMs ?? 0)}`;
  }
}

function EnemyTable({
  title,
  showAll,
  goal,
  list,
  chosen,
  nameOf,
  pick,
}: {
  title: string;
  /** Při hledání se nic neschovává. */
  showAll: boolean;
  goal: EnemyGoal;
  list: EnemyAdvice[];
  chosen: GameId | null;
  nameOf: NameOf;
  pick(enemy: GameId): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded || showAll ? list : list.slice(0, LIST_LIMIT);
  return (
    <section>
      <h3>{title}</h3>
      <table>
        <thead>
          <tr>
            <th scope="col">Nepřítel</th>
            <th scope="col">Styl</th>
            <th scope="col" className="number">
              Zisk
            </th>
          </tr>
        </thead>
        <tbody>
          {visible.map((advice) => (
            <tr key={advice.enemy} className={advice.enemy === chosen ? "running" : undefined}>
              <td>
                <button type="button" className="link" onClick={() => pick(advice.enemy)}>
                  {nameOf(advice.enemy)}
                </button>
                {advice.task && (
                  <small>
                    úkol od {nameOf(advice.task.master)}
                    {advice.task.active && ", právě vybraný"}
                  </small>
                )}
                {advice.risks.map((risk) => (
                  <small key={risk}>{risk}</small>
                ))}
              </td>
              <td>{nameFromId(advice.gear.style)}</td>
              <td className="number">{valueText(goal, advice)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {visible.length < list.length && (
        <button type="button" className="outline more" onClick={() => setExpanded(true)}>
          Ukázat všech {list.length}
        </button>
      )}
    </section>
  );
}

function Upgrades({ report, nameOf }: { report: UpgradeReport; nameOf: NameOf }) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [source, setSource] = useState("");
  const types = [...new Set(report.upgrades.map((upgrade) => upgrade.type))];
  const sources = [...new Set(report.upgrades.map((upgrade) => upgrade.source.type))];
  // Pro jiného nepřítele může vybraný druh chybět.
  const chosenType = types.find((id) => id === type);
  const chosenSource = sources.find((id) => id === source);
  const isFiltered = Boolean(query.trim() || chosenType || chosenSource);
  const upgrades = report.upgrades.filter(
    (upgrade) =>
      matches(query, nameOf(upgrade.item), sourceText(upgrade, nameOf)) &&
      (!chosenType || upgrade.type === chosenType) &&
      (!chosenSource || upgrade.source.type === chosenSource),
  );
  const unreachable = report.unreachable.filter(({ item }) => matches(query, nameOf(item)));
  const visible = expanded || isFiltered ? upgrades : upgrades.slice(0, LIST_LIMIT);
  return (
    <>
      {report.upgrades.length > LIST_LIMIT && (
        <div className="row controls">
          <SearchField label="Hledat předmět nebo zdroj" value={query} onChange={setQuery} />
          <FilterSelect
            label="Druh"
            options={types.map((id) => [id, nameFromId(id)])}
            value={chosenType ?? ""}
            onChange={setType}
          />
          <FilterSelect
            label="Jak ho získat"
            options={sources.map((id) => [id, SOURCES[id]])}
            value={chosenSource ?? ""}
            onChange={setSource}
          />
        </div>
      )}
      {isFiltered && upgrades.length === 0 && <p>Filtru nic neodpovídá.</p>}
      {report.upgrades.length === 0 && (
        <p>Nic, co teď umíš získat, by proti němu znatelně nepomohlo.</p>
      )}
      {upgrades.length > 0 && (
        <table>
          <thead>
            <tr>
              <th scope="col">Předmět</th>
              <th scope="col">Jak ho získat</th>
              <th scope="col" className="number">
                Přínos
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.map((upgrade) => (
              <tr key={upgrade.item}>
                <td>
                  {upgrade.quantity > 1 && `${formatNumber(upgrade.quantity)}× `}
                  {nameOf(upgrade.item)}
                  <small>
                    {nameFromId(upgrade.type)}, {nameFromId(upgrade.style)}
                  </small>
                </td>
                <td>
                  {sourceText(upgrade, nameOf)}
                  <small>
                    {upgrade.estimatedMs === null
                      ? "čas neumím odhadnout"
                      : `asi ${formatDuration(upgrade.estimatedMs)}`}
                  </small>
                  {upgrade.missing.length > 0 && (
                    <small>
                      chybí{" "}
                      {upgrade.missing
                        .map(({ id, quantity }) => `${formatNumber(quantity)}× ${nameOf(id)}`)
                        .join(", ")}
                    </small>
                  )}
                </td>
                <td className="number">
                  <Benefit {...upgrade} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {visible.length < upgrades.length && (
        <button type="button" className="outline more" onClick={() => setExpanded(true)}>
          Ukázat všech {upgrades.length}
        </button>
      )}
      {unreachable.length > 0 && (
        <details>
          <summary>Pomohlo by, ale neznám způsob, jak to teď získat ({unreachable.length})</summary>
          <ul className="plain">
            {unreachable.map((entry) => (
              <li key={entry.item}>
                {nameOf(entry.item)} <Benefit {...entry} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function sourceText({ source }: UpgradeAdvice, nameOf: NameOf): string {
  switch (source.type) {
    case "craft":
      return source.skill ? `Výroba, ${nameFromId(source.skill)}` : "Výroba";
    case "shop":
      return "Obchod";
    case "upgrade":
      return "Vylepšení předmětu";
    case "drop":
      return source.skill
        ? `${nameFromId(source.skill)}, ${nameFromId(source.id)}`
        : `Padá z ${nameOf(source.id)}`;
  }
}

function Benefit({ gain, survivalGain }: { gain: number; survivalGain: number }) {
  const signed = (value: number) => `${value > 0 ? "+" : ""}${formatDecimal(value * 100)}`;
  // Pod půl procenta je rozdíl jen nepřesnost simulace.
  const survival = Math.abs(survivalGain) >= 0.005;
  return (
    <>
      {signed(gain)} % zabití
      {survival && <small>přežití {signed(survivalGain)} p. b.</small>}
    </>
  );
}
