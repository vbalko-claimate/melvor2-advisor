import { type ReactNode, useEffect, useState } from "react";
import { useIsWorking } from "./pending.js";

/** Kratší čekání se nepočítá, čísla by jen problikla. */
const SHOW_SECONDS_FROM = 3;

/** Na tomhle místě se teprve počítá. Běžící vteřiny ukazují, že se nic nezaseklo. */
export function Busy({ text }: { text: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - start) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="busy" aria-busy="true">
      <p>
        <i className="spinner" />
        <span role="status">{text}</span>
        {seconds >= SHOW_SECONDS_FROM && (
          <span className="soft" aria-hidden="true">
            {seconds} s
          </span>
        )}
      </p>
      <div className="busy-bar" />
    </div>
  );
}

/** Počítá se cokoli, i když na stránce zatím zůstává předchozí výsledek. */
export function WorkingBar() {
  if (!useIsWorking()) return null;
  return (
    <div className="working">
      <div className="busy-bar" />
      <span>
        <i className="spinner" />
        Počítám
      </span>
    </div>
  );
}

/** Tlačítko, které do konce akce ukazuje, že pracuje, a nejde zmáčknout podruhé. */
export function ActionButton({
  onClick,
  busy = false,
  busyText,
  disabled = false,
  submit = false,
  children,
}: {
  /** U odesílacího tlačítka práci spouští formulář a hlásí ji přes `busy`. */
  onClick?(): Promise<unknown>;
  busy?: boolean;
  busyText: string;
  disabled?: boolean;
  submit?: boolean;
  children: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const isBusy = busy || pending;
  const run = async () => {
    if (!onClick) return;
    setPending(true);
    try {
      await onClick();
    } finally {
      setPending(false);
    }
  };
  return (
    <button
      type={submit ? "submit" : "button"}
      className="outline"
      disabled={disabled || isBusy}
      aria-busy={isBusy}
      onClick={submit ? undefined : run}
    >
      {isBusy && <i className="spinner" />}
      {isBusy ? busyText : children}
    </button>
  );
}
