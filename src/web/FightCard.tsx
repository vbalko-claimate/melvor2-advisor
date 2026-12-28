import type { FightOption, FightStep } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import { formatDuration, formatNumber, nameFromId } from "./format.js";
import { sceneFor } from "./scenes.js";

export const fightTitle = ({ option }: FightStep): string => `Poraz ${option.name}`;

/** Souboj jako hlavní návrh: koho, v čem a jak dlouho to vydrží. */
export function FightCard({
  step,
  isRunning,
  nameOf,
  open,
  compareGear,
  exclude,
}: {
  step: FightStep;
  isRunning: boolean;
  nameOf(id: GameId): string;
  open(): void;
  compareGear(): void;
  exclude(): void;
}) {
  const { option, reasonText, estimatedMs } = step;
  const { fight } = option.gear;
  const experience = fight.experiencePerHour.reduce((sum, { value }) => sum + value, 0);
  return (
    <div className="hero">
      <div>
        <h1>{fightTitle(step)}</h1>
        <p>
          {isRunning && "Už to děláš. "}
          {reasonText}
        </p>
        <div className="figures">
          <div>
            <b>{formatDuration(estimatedMs)}</b>
            <span>{timeLabel(step)}</span>
          </div>
          <div>
            <b>{formatNumber(experience)}</b>
            <span>bojových XP za hodinu</span>
          </div>
        </div>
        <FightSetup option={option} nameOf={nameOf} />
        <div className="buttons">
          <button type="button" className="outline" onClick={compareGear}>
            Porovnat sestavy
          </button>
          <button type="button" className="outline" onClick={open}>
            Jak to vyšlo
          </button>
          <button type="button" className="outline" onClick={exclude}>
            Nenavrhovat boj
          </button>
        </div>
      </div>
      <img src={sceneFor(undefined)} alt="" />
    </div>
  );
}

/** V čem na nepřítele jít a na jak dlouho vystačí zásoby. */
export function FightSetup({
  option: { area, food, gear },
  nameOf,
}: {
  option: FightOption;
  nameOf(id: GameId): string;
}) {
  const { fight, supplies } = gear;
  const put = gear.changes.flatMap(({ to }) => to ?? []).map(nameOf);
  // Slot, který má zůstat prázdný, třeba štít k obouruční zbrani.
  const off = gear.changes.flatMap(({ from, to }) => (from && !to ? nameOf(from) : []));
  const lasting = [food, supplies].flatMap((entry) =>
    entry ? [`${nameOf(entry.item)} vystačí na ${formatDuration(entry.lastsForMs)}`] : [],
  );
  return (
    <>
      <p>
        {area && `${area}. `}
        Styl {nameFromId(gear.style)}, postoj {nameFromId(fight.player.stance)}
        {fight.spell && `, kouzlo ${nameOf(fight.spell)}`}.{" "}
        {put.length > 0 && `Vezmi si ${put.join(", ")}. `}
        {off.length > 0 && `Sundej ${off.join(", ")}. `}
        {put.length + off.length === 0 && "Vybavení měnit nemusíš."}
      </p>
      <p>
        Bezpečné i bez dozoru{lasting.length > 0 && `, ${lasting.join(", ")}`}. Čísla jsou odhad.
      </p>
    </>
  );
}

function timeLabel({ targetKills, targetLevel, targetSkill }: FightStep): string {
  if (targetKills !== null) return `na ${formatNumber(targetKills)} zabití`;
  if (targetLevel === null) return "vystačí zásoby";
  return `do levelu ${targetLevel}${targetSkill ? ` v ${nameFromId(targetSkill)}` : ""}`;
}
