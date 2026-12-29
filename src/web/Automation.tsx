import { type FormEvent, useEffect, useState } from "react";
import type { ActionAdvice } from "../contracts/advice.js";
import type { AutomationRun } from "../contracts/automation.js";
import type { GameId } from "../contracts/common.js";
import type { GameState } from "../contracts/game-state.js";
import { get } from "./api.js";
import { ActionButton, Busy } from "./Busy.js";
import { nameFromId } from "./format.js";
import { LaunchButton } from "./LaunchButton.js";
import { Picker } from "./Picker.js";
import { COMBAT } from "./plan-state.js";
import { type Automation as Addon, useAutomation } from "./use-automation.js";
import { useGoal } from "./use-goal.js";
import { readExcludedSkills } from "./use-next-steps.js";

const MAX_HOURS = 24;
const SETTINGS_KEY = "automation";

interface Settings {
  hours: string;
  /** Vyřazené jen z automatiky, v návrzích zůstávají. */
  excluded: string[];
  dryRun: boolean;
}

/** Ovládání místního doplňku, který hru přepíná sám. */
export function Automation({ state }: { state: GameState }) {
  const automation = useAutomation();
  if (!automation) {
    return (
      <div className="empty">
        <h1>Automatika tu není</h1>
        <p>Rádce sám hru neovládá. K tomu potřebuje místní doplněk a ten teď není připojený.</p>
      </div>
    );
  }
  return <Controls automation={automation} state={state} />;
}

function Controls({ automation, state }: { automation: Addon; state: GameState }) {
  const { run, skills, log } = automation.status;
  const [failure, setFailure] = useState<string | null>(null);
  const { activeAction } = state;
  return (
    <>
      <h1>{titleOf(run)}</h1>
      <div className="automation-state">
        <p>
          {run?.endsAt && `Skončí v ${clock(run.endsAt)}. `}
          {activeAction ? `Ve hře běží ${activeAction.name}.` : "Ve hře teď nic neběží."}
        </p>
        {run && (
          <ActionButton
            busyText="Vypínám"
            onClick={async () => setFailure((await automation.stop())?.message ?? null)}
          >
            Vypnout
          </ActionButton>
        )}
      </div>
      {failure && <p role="alert">{failure}</p>}
      <Watch automation={automation} characterId={state.characterId} setFailure={setFailure} />
      <Direct skills={skills.filter((skill) => skill !== COMBAT)} state={state} />
      <section>
        <h2>Poslední záznamy</h2>
        {log.length === 0 && <p className="soft">Zatím nic.</p>}
        <ul className="automation-log">
          {log.map(({ at, text }) => (
            <li key={`${at} ${text}`}>
              <span className="soft">{at}</span> {text}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function Watch({
  automation,
  characterId,
  setFailure,
}: {
  automation: Addon;
  characterId: string;
  setFailure(message: string | null): void;
}) {
  const { run, skills } = automation.status;
  const [settings, setSettings] = useState(readSettings);
  const [starting, setStarting] = useState(false);
  const [goal] = useGoal(characterId);
  const fromAdvice = readExcludedSkills(characterId);
  const { excluded, dryRun } = settings;
  const change = (part: Partial<Settings>) => {
    const next = { ...settings, ...part };
    setSettings(next);
    writeSettings(next);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const own = excluded as GameId[];
    setStarting(true);
    const result = await automation.watch({
      hours: Number(settings.hours),
      excludedSkills: [...new Set([...fromAdvice, ...own])],
      dryRun,
      goal,
      startNow: false,
    });
    setStarting(false);
    setFailure(result?.message ?? null);
  };
  return (
    <section>
      <h2>Hlídání</h2>
      <p>
        Když akce skončí nebo splní svůj cíl, pustí se další návrh. Co pustíš ve hře ty, poběží až
        do konce, pokud to při zapnutí není zrovna krok tvého plánu. Když máš cíl, jdou jeho kroky
        první. Souboj se pustí, jen když je bezpečný i bez dozoru a máš na sobě všechno, co je na
        něj potřeba. Skončí na cíli, nebo když začne docházet jídlo. Převlékání, prodej, nákupy a
        vylepšení zůstávají na tobě, na ty z plánu tě upozorní.
      </p>
      <form onSubmit={submit}>
        <fieldset className="automation-form" disabled={run !== null || starting}>
          <legend className="hidden">Nastavení hlídání</legend>
          <div className="controls">
            <label>
              Kolik hodin hlídat
              <input
                type="number"
                min="0.5"
                max={MAX_HOURS}
                step="0.5"
                required
                value={settings.hours}
                onChange={(event) => change({ hours: event.target.value })}
              />
            </label>
          </div>
          <fieldset className="automation-skills">
            <legend>Co smí pouštět</legend>
            {skills.map((skill) => {
              const inAdvice = fromAdvice.includes(skill);
              return (
                <label key={skill} className="check">
                  <input
                    type="checkbox"
                    disabled={inAdvice}
                    checked={!inAdvice && !excluded.includes(skill)}
                    onChange={(event) =>
                      change({
                        excluded: event.target.checked
                          ? excluded.filter((id) => id !== skill)
                          : [...excluded, skill],
                      })
                    }
                  />
                  <span>
                    {skill === COMBAT ? "Souboje" : nameFromId(skill)}
                    {inAdvice && <small>Vyřazeno z návrhů</small>}
                  </span>
                </label>
              );
            })}
          </fieldset>
          <label className="check">
            <input
              type="checkbox"
              checked={dryRun}
              onChange={(event) => change({ dryRun: event.target.checked })}
            />
            Jen nanečisto: zapíše, co by pustil, ale na nic neklikne
          </label>
          <p className="soft">
            {goal ? "Počítá i s tvým cílem. " : "Cíl zatím nemáš, vybereš ho v části Cíle. "}
            Změny cíle a vyřazených skillů platí od dalšího zapnutí.
          </p>
          <ActionButton submit busy={starting} busyText="Zapínám hlídání">
            Zapnout hlídání
          </ActionButton>
        </fieldset>
      </form>
    </section>
  );
}

/** Pustí jakoukoli akci, na kterou postava teď má. */
function Direct({ skills, state }: { skills: GameId[]; state: GameState }) {
  const { characterId, savedAt, activeAction } = state;
  const [skill, setSkill] = useState(skills[0]);
  const [loaded, setLoaded] = useState<{ skill: GameId; actions: ActionAdvice[] } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: s novým savem se mění i zásoby
  useEffect(() => {
    if (!skill) return;
    let active = true;
    get<"GET /api/advice/skill">("/api/advice/skill", { character: characterId, skill }).then(
      (result) => {
        if (active && result.ok) setLoaded({ skill, actions: result.data.actions });
      },
    );
    return () => {
      active = false;
    };
  }, [characterId, savedAt, skill]);

  const ready = (loaded?.skill === skill ? loaded?.actions : undefined)?.filter(
    ({ availability, supplies }) => availability === "met" && !supplies?.missing.length,
  );
  const action = ready?.find(({ recipe }) => recipe === picked) ?? ready?.[0];
  return (
    <section>
      <h2>Pustit akci hned</h2>
      <p>Vymění to, co ve hře právě běží.</p>
      <div className="row controls">
        <label>
          Skill
          <select value={skill} onChange={(event) => setSkill(event.target.value as GameId)}>
            {skills.map((id) => (
              <option key={id} value={id}>
                {nameFromId(id)}
              </option>
            ))}
          </select>
        </label>
        {ready && (
          <Picker
            label="Akce"
            options={ready.map(({ recipe, name }) => ({ id: recipe, name }))}
            value={action?.recipe ?? null}
            onChange={setPicked}
            empty={ready.length === 0 ? "Teď nic nejde pustit" : undefined}
          />
        )}
        {action && (
          <LaunchButton
            action={action}
            isRunning={
              activeAction?.entity === action.skill && activeAction.recipe === action.recipe
            }
          />
        )}
      </div>
      {!ready && <Busy text="Zjišťuji, na co máš suroviny." />}
    </section>
  );
}

function titleOf(run: AutomationRun | null): string {
  if (!run) return "Hlídání je vypnuté";
  if (run.launching) return `Pouštím ${run.launching}`;
  return run.dryRun ? "Hlídám jen nanečisto" : "Hlídání běží";
}

const clock = (time: string): string =>
  new Date(time).toLocaleTimeString("cs-CZ", { hour: "numeric", minute: "2-digit" });

export function readSettings(): Settings {
  const defaults: Settings = { hours: "8", excluded: [], dryRun: false };
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<Settings>;
    return {
      hours: typeof stored.hours === "string" ? stored.hours : defaults.hours,
      excluded: Array.isArray(stored.excluded) ? stored.excluded : defaults.excluded,
      dryRun: stored.dryRun === true,
    };
  } catch {
    return defaults;
  }
}

function writeSettings(settings: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Bez úložiště platí nastavení jen do obnovení stránky.
  }
}
