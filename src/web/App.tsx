import { useEffect, useState } from "react";
import type { GameState } from "../contracts/game-state.js";
import { Alert } from "./Alert.js";
import { Automation } from "./Automation.js";
import type { ApiFailure } from "./api.js";
import { Bank } from "./Bank.js";
import { Busy, WorkingBar } from "./Busy.js";
import { Character } from "./Character.js";
import { Equipment, type SuggestedFight } from "./Equipment.js";
import { formatAge, formatNumber, nameFromId } from "./format.js";
import { Goals } from "./Goals.js";
import { Now } from "./Now.js";
import { Skills } from "./Skills.js";
import { AutomationContext, useAutomationSource } from "./use-automation.js";
import { type CharacterView, useCharacter } from "./use-character.js";

const VIEWS = {
  ted: "Teď",
  postava: "Postava",
  skilly: "Skilly",
  vybaveni: "Vybavení",
  cile: "Cíle",
  banka: "Banka",
  automatika: "Automatika",
} as const;
type View = keyof typeof VIEWS;

export function App() {
  const character = useCharacter();
  const [view, navigate] = useView();
  /** Souboj, ze kterého se z návrhu přešlo na Vybavení. */
  const [suggested, setSuggested] = useState<SuggestedFight | null>(null);
  const { state, items, failure, staleReason } = character;
  const automation = useAutomationSource(state?.characterId ?? null);
  // Bez doplňku by záložka neměla co nabídnout.
  const views = (Object.keys(VIEWS) as View[]).filter((key) => key !== "automatika" || automation);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reaguje na změnu obrazovky
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view]);

  return (
    <AutomationContext value={automation}>
      <div className="app">
        <nav aria-label="Hlavní">
          <b>Rádce pro Melvor</b>
          {views.map((key) => (
            <a
              key={key}
              href={`#${key}`}
              aria-current={key === view ? "page" : undefined}
              onClick={() => {
                setSuggested(null);
                navigate(key);
              }}
            >
              {VIEWS[key]}
            </a>
          ))}
        </nav>
        <div>
          {state && <Header state={state} view={character} />}
          <div role="status">
            {state && staleReason && (
              <p className="message">
                <strong>Nová data se nedaří načíst.</strong> {staleReason} Ukazuji poslední platný
                stav.
              </p>
            )}
            {state && <Alert key={state.characterId} state={state} />}
          </div>
          {state && <Diagnostics state={state} hasItems={items !== null} />}
          <main>
            {!state && <Waiting failure={failure} />}
            {state && view === "ted" && (
              <Now
                key={state.characterId}
                state={state}
                items={items}
                compareGear={(fight) => {
                  setSuggested(fight);
                  window.location.hash = "vybaveni";
                }}
              />
            )}
            {state && view === "postava" && <Character state={state} items={items} />}
            {state && view === "skilly" && (
              <Skills key={state.characterId} state={state} items={items} />
            )}
            {state && view === "vybaveni" && (
              <Equipment
                key={`${state.characterId} ${suggested?.enemy}`}
                state={state}
                items={items}
                suggested={suggested}
              />
            )}
            {state && view === "cile" && (
              <Goals key={state.characterId} state={state} items={items} />
            )}
            {state && view === "banka" && (
              <Bank bank={state.bank} tabs={state.bankTabs} items={items} />
            )}
            {state && view === "automatika" && <Automation state={state} />}
          </main>
        </div>
      </div>
    </AutomationContext>
  );
}

function viewFromAddress(): View {
  const name = window.location.hash.slice(1);
  return name in VIEWS ? (name as View) : "ted";
}

/** Obrazovka je v adrese, aby fungovalo obnovení stránky a tlačítko zpět. */
function useView(): [View, (view: View) => void] {
  const [view, setView] = useState<View>(viewFromAddress);
  useEffect(() => {
    const update = () => setView(viewFromAddress());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return [view, setView];
}

function Header({ state, view }: { state: GameState; view: CharacterView }) {
  const { characters, select } = view;
  return (
    <header>
      {characters.length > 1 ? (
        <select
          id="character"
          aria-label="Postava"
          value={state.characterId}
          onChange={(event) => select(event.target.value)}
        >
          {characters.map(({ characterId, characterName }) => (
            <option key={characterId} value={characterId}>
              {characterName}
            </option>
          ))}
        </select>
      ) : (
        <strong>{state.characterName}</strong>
      )}
      {state.currencies.map(({ id, quantity }) => (
        <span key={id}>
          {formatNumber(quantity)} {nameFromId(id)}
        </span>
      ))}
      <WorkingBar />
      <Age savedAt={state.savedAt} />
    </header>
  );
}

function Age({ savedAt }: { savedAt: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="age">Data stará {formatAge(now - Date.parse(savedAt))}</span>;
}

function Diagnostics({ state, hasItems }: { state: GameState; hasItems: boolean }) {
  const { diagnostics } = state;
  if (diagnostics.length === 0 && hasItems) return null;
  return (
    <div className="message">
      {!hasItems && <p>Herní data nejsou k dispozici, místo názvů ukazuji ID předmětů.</p>}
      {diagnostics.length > 0 && (
        <details>
          <summary>Některé údaje můžou chybět ({diagnostics.length})</summary>
          <ul>
            {diagnostics.map(({ code, path, message }) => (
              <li key={`${code} ${path}`}>
                {path}: {message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Waiting({ failure }: { failure: ApiFailure | null }) {
  if (failure?.code === "SAVE_NOT_FOUND") {
    return (
      <div className="empty">
        <h1>Nenašel jsem žádnou postavu</h1>
        <p>Hledal jsem savy hry ze Steamu v této složce:</p>
        <code>~/Library/Application Support/Games By Malcs/Melvor Idle 2</code>
        <p>Jestli je máš jinde, spusť rádce s vlastní cestou:</p>
        <code>pnpm start --user-data "/cesta/ke složce"</code>
      </div>
    );
  }
  if (failure) {
    return (
      <div className="empty">
        <h1>Postavu se nedaří načíst</h1>
        <p>{failure.message} Zkouším to dál.</p>
      </div>
    );
  }
  return (
    <div aria-busy="true">
      <h1>Načítám postavu</h1>
      <Busy text="Čtu save a herní data." />
    </div>
  );
}
