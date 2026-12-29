import { useEffect, useState } from "react";
import { get } from "./api.js";

const EVERY_MS = 1000;

/** Co výpočet zrovna dělá a co už má za sebou. Bez toho by dlouhé čekání vypadalo zaseknutě. */
export function Progress() {
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    const load = async () => {
      const result = await get<"GET /api/progress">("/api/progress");
      if (active && result.ok) setLines(result.data);
    };
    load();
    const timer = window.setInterval(load, EVERY_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);
  const [current, ...earlier] = lines.toReversed();
  if (!current) return null;
  // Čtečka by se u řádků, které se mění každou vteřinu, nezastavila.
  return (
    <ul className="progress-log" aria-hidden="true">
      <li>{current}</li>
      {earlier.map((line) => (
        <li key={line} className="soft">
          {line}
        </li>
      ))}
    </ul>
  );
}
