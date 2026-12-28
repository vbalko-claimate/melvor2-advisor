import type { FightEstimate } from "../contracts/advice.js";
import { Bonuses, Panel } from "./Breakdown.js";
import { formatDecimal, formatNumber, nameFromId } from "./format.js";

/** Boční panel s hodnotami, ze kterých vyšel odhad souboje. */
export function FightBreakdown({
  title,
  fight,
  close,
}: {
  title: string;
  fight: FightEstimate;
  close(): void;
}) {
  const { player, opponent } = fight;
  const percent = (value: number) => `${formatDecimal(value * 100)} %`;
  const seconds = (value: number) => `${formatDecimal(value / 1000)} s`;
  const rows: [string, string, string][] = [
    ["Zdraví", formatNumber(player.maxHitpoints), formatNumber(opponent.maxHitpoints)],
    ["Šance na zásah", percent(player.hitChance), percent(opponent.hitChance)],
    ["Max hit", formatNumber(player.maxHitDealt), formatNumber(opponent.maxHitDealt)],
    ["Útok každých", seconds(player.attackIntervalMs), seconds(opponent.attackIntervalMs)],
    ["Kritický zásah", percent(player.criticalChance), percent(opponent.criticalChance)],
    ["Přesnost", formatNumber(player.accuracy), formatNumber(opponent.accuracy)],
    ["Úhyb", formatNumber(player.evasion), formatNumber(opponent.evasion)],
    ["Odolnost", percent(player.resistance), percent(opponent.resistance)],
  ];
  return (
    <Panel title={title} close={close}>
      <p>
        <strong>Odhad.</strong> Vychází ze simulace mnoha soubojů, skutečné číslo se může lišit.
      </p>
      <h3>Výpočet</h3>
      <dl>
        <div className="pair">
          <dt>Souboj trvá průměrně</dt>
          <dd>{seconds(fight.killTimeMs)}</dd>
        </div>
        <div className="pair">
          <dt>Čekání na dalšího nepřítele</dt>
          <dd>{seconds(fight.spawnMs)}</dd>
        </div>
        <div className="pair">
          <dt>Přijaté poškození za hodinu</dt>
          <dd>{formatNumber(fight.damageTakenPerHour)}</dd>
        </div>
        {fight.experiencePerHour.map(({ skill, value }) => (
          <div className="pair" key={skill}>
            <dt>{nameFromId(skill)} za hodinu</dt>
            <dd>{formatNumber(value)} XP</dd>
          </div>
        ))}
      </dl>
      <h3>Ty a nepřítel</h3>
      <table>
        <thead>
          <tr>
            <th scope="col">Hodnota</th>
            <th scope="col" className="number">
              Ty
            </th>
            <th scope="col" className="number">
              Nepřítel
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, own, other]) => (
            <tr key={label}>
              <td>{label}</td>
              <td className="number">{own}</td>
              <td className="number">{other}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Bonuses applied={fight.applied} notApplied={fight.notApplied} />
    </Panel>
  );
}
