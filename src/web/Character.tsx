import { useState } from "react";
import type { GameId } from "../contracts/common.js";
import type { GameState, SkillState } from "../contracts/game-state.js";
import { formatNumber, levelProgress, nameFromId } from "./format.js";
import camp from "./scenes/camp.svg";
import mining from "./scenes/mining.svg";
import smithing from "./scenes/smithing.svg";
import woodcutting from "./scenes/woodcutting.svg";
import type { Items } from "./use-character.js";

const SCENES: Record<GameId, string> = {
  "MelvorBase:Mining": mining,
  "MelvorBase:Smithing": smithing,
  "MelvorBase:Woodcutting": woodcutting,
};

export function Character({ state, items }: { state: GameState; items: Items | null }) {
  return (
    <>
      <RunningAction state={state} />
      <Skills skills={state.skills} />
      <Equipment state={state} items={items} />
    </>
  );
}

function RunningAction({ state }: { state: GameState }) {
  const { activeAction, skills, totalLevel } = state;
  const skill = skills.find(({ id }) => id === activeAction?.entity);
  const progress = skill && levelProgress(skill);
  return (
    <div className="hero">
      <div>
        <h1>{activeAction ? activeAction.name : "Teď nic neběží"}</h1>
        {activeAction && <p>Právě běží {nameFromId(activeAction.entity)}.</p>}
        <div className="figures">
          {skill && (
            <div>
              <b>{skill.level ?? "?"}</b>
              <span>level {nameFromId(skill.id)}</span>
            </div>
          )}
          {skill && progress && (
            <div>
              <b>{formatNumber(progress.remaining)}</b>
              <span>XP do levelu {(skill.level ?? 0) + 1}</span>
            </div>
          )}
          <div>
            <b>{formatNumber(totalLevel)}</b>
            <span>celkový level</span>
          </div>
        </div>
      </div>
      <img src={(activeAction && SCENES[activeAction.entity]) ?? camp} alt="" />
    </div>
  );
}

function Skills({ skills }: { skills: SkillState[] }) {
  return (
    <section>
      <h2>Skilly</h2>
      <ul className="skills">
        {skills
          .toSorted((a, b) => b.experience - a.experience)
          .map((skill) => {
            const progress = levelProgress(skill);
            return (
              <li key={skill.id}>
                <strong>{nameFromId(skill.id)}</strong>
                <b>{skill.level ?? "?"}</b>
                <div className="bar" aria-hidden="true">
                  <i style={{ width: `${(progress?.fraction ?? 1) * 100}%` }} />
                </div>
                <span>
                  {progress
                    ? `chybí ${formatNumber(progress.remaining)} XP`
                    : `${formatNumber(skill.experience)} XP`}
                </span>
              </li>
            );
          })}
      </ul>
    </section>
  );
}

function Equipment({ state, items }: { state: GameState; items: Items | null }) {
  const [selected, setSelected] = useState<GameId | null>(null);
  const loadout = state.loadouts.find(({ id }) => id === selected);
  const equipment = loadout?.equipment ?? state.equipment;
  return (
    <section>
      <div className="row">
        <h2>Vybavení</h2>
        {state.loadouts.length > 0 && (
          <fieldset className="segments">
            <legend className="hidden">Sestava</legend>
            <button type="button" aria-pressed={!loadout} onClick={() => setSelected(null)}>
              Teď
            </button>
            {state.loadouts
              .toSorted((a, b) => a.id.localeCompare(b.id))
              .map(({ id }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={id === loadout?.id}
                  onClick={() => setSelected(id)}
                >
                  {nameFromId(id)}
                </button>
              ))}
          </fieldset>
        )}
      </div>
      <table>
        <thead>
          <tr>
            <th scope="col">Slot</th>
            <th scope="col">Předmět</th>
            <th scope="col" className="number">
              Počet
            </th>
          </tr>
        </thead>
        <tbody>
          {equipment.map(({ slot, item, quantity, occupiedByOtherSlot }) => (
            <tr key={slot}>
              <td>{nameFromId(slot)}</td>
              <td className={item && !occupiedByOtherSlot ? "" : "soft"}>
                {item ? (items?.[item]?.name ?? nameFromId(item)) : "prázdný"}
                {occupiedByOtherSlot && " (z jiného slotu)"}
              </td>
              <td className="number">{quantity > 1 ? formatNumber(quantity) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
