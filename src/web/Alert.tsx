import { useEffect, useState } from "react";
import type { NextStep, RunAlert } from "../contracts/advice.js";
import type { GameState } from "../contracts/game-state.js";
import { actionTitle } from "./action-title.js";
import { get } from "./api.js";
import { fightTitle } from "./FightCard.js";
import { formatDuration } from "./format.js";
import { readGoal } from "./use-goal.js";
import { readExcludedSkills } from "./use-next-steps.js";

const ENABLED_KEY = "system-alerts";
const SHOWN_KEY = "last-alert";

const keyOf = ({ kind, name, since }: RunAlert): string => `${kind} ${name} ${since}`;

const headingOf = ({ kind, name, remainingMs }: RunAlert): string => {
  if (kind === "stopped") return name ? `Už neběží: ${name}.` : "Teď nic neběží.";
  const left = remainingMs ? `vystačí asi na ${formatDuration(remainingMs)}` : "právě docházejí";
  return `Brzy skončí: ${name}. Zásoby ${left}.`;
};

/** Upozornění, že akce skončila nebo brzy skončí, i s tím, co pustit dál. */
export function Alert({ state }: { state: GameState }) {
  const { characterId, savedAt } = state;
  const [alert, setAlert] = useState<RunAlert | null>(null);
  const [next, setNext] = useState<{ key: string; title: string | null } | null>(null);
  const key = alert && keyOf(alert);

  // biome-ignore lint/correctness/useExhaustiveDependencies: nový save může znamenat konec akce
  useEffect(() => {
    let active = true;
    get<"GET /api/alert">("/api/alert", { character: characterId }).then((result) => {
      if (active && result.ok) setAlert(result.data);
    });
    return () => {
      active = false;
    };
  }, [characterId, savedAt]);

  // Návrh stačí najít jednou, výpočet s cílem a souboji trvá déle.
  // biome-ignore lint/correctness/useExhaustiveDependencies: stejné upozornění se neopakuje
  useEffect(() => {
    if (!alert || !key) return;
    let active = true;
    nextTitle(characterId, alert).then((title) => {
      if (!active) return;
      setNext({ key, title });
      notify(key, headingOf(alert), title);
    });
    return () => {
      active = false;
    };
  }, [characterId, key]);

  if (!alert) return null;
  const title = next?.key === key ? next.title : null;
  return (
    <p className="message">
      <strong>{headingOf(alert)}</strong> {title && `Pusť dál: ${title}. `}
      <a href="#ted">Všechny návrhy</a>
    </p>
  );
}

async function nextTitle(characterId: string, alert: RunAlert): Promise<string | null> {
  const goal = readGoal(`goal:${characterId}`);
  const result = await get<"GET /api/advice/next">("/api/advice/next", {
    character: characterId,
    exclude: readExcludedSkills(characterId),
    fights: "1",
    ...(goal && { goal: JSON.stringify(goal) }),
  });
  const nameOf = (step: NextStep) => (step.kind === "skill" ? step.action.name : step.option.name);
  const steps = result.ok ? result.data.steps : [];
  // Končící akci nemá smysl navrhovat znovu.
  const step = steps.find((entry) => alert.kind === "stopped" || nameOf(entry) !== alert.name);
  if (!step) return null;
  return step.kind === "skill" ? actionTitle(step.action) : fightTitle(step);
}

/** Každé upozornění pošle systému jen jednou, i po obnovení stránky. */
function notify(key: string, heading: string, title: string | null): void {
  if (!isEnabled()) return;
  try {
    if (localStorage.getItem(SHOWN_KEY) === key) return;
    localStorage.setItem(SHOWN_KEY, key);
  } catch {
    // Bez úložiště se po obnovení stránky může zopakovat.
  }
  const notification = new Notification(heading, {
    tag: key,
    ...(title && { body: `Pusť dál: ${title}` }),
  });
  notification.onclick = () => {
    window.focus();
    window.location.hash = "ted";
  };
}

const isSupported = (): boolean => "Notification" in window;

function isEnabled(): boolean {
  try {
    return (
      isSupported() &&
      Notification.permission === "granted" &&
      localStorage.getItem(ENABLED_KEY) === "1"
    );
  } catch {
    return false;
  }
}

/** Zapnutí upozornění mimo appku. Prohlížeč se na povolení ptá sám. */
export function AlertSetting() {
  const [enabled, setEnabled] = useState(isEnabled);
  const [denied, setDenied] = useState(false);
  if (!isSupported()) return null;
  const change = async (wanted: boolean) => {
    const permission = wanted ? await Notification.requestPermission() : null;
    setDenied(permission === "denied");
    try {
      localStorage.setItem(ENABLED_KEY, wanted ? "1" : "0");
    } catch {
      // Bez úložiště nejde volbu zapamatovat.
    }
    setEnabled(isEnabled());
  };
  return (
    <>
      <label className="check">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => change(event.target.checked)}
        />
        Upozornit i mimo appku, když akce skončí nebo jí brzy dojdou zásoby
      </label>
      {denied && (
        <p className="soft">
          Prohlížeč upozornění blokuje. Povolíš je v jeho nastavení pro tuhle stránku.
        </p>
      )}
    </>
  );
}
