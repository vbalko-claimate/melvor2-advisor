import { useState } from "react";
import type { ActionAdvice } from "../contracts/advice.js";
import type { LaunchRequest } from "../contracts/automation.js";
import { ActionButton } from "./Busy.js";
import { useAutomation } from "./use-automation.js";

/** Pustí akci ve hře. Bez doplňku nebo u skillu, který doplněk neumí, se neukáže. */
export function LaunchButton({
  action: { skill, name },
  product,
  level,
  isRunning,
}: {
  action: Pick<ActionAdvice, "skill" | "name">;
  /** Co je potřeba vyrobit, když se akce pouští kvůli plánu. */
  product?: LaunchRequest["product"];
  level?: LaunchRequest["level"];
  isRunning: boolean;
}) {
  const automation = useAutomation();
  /** Co se z tohoto tlačítka pouštělo a proč to případně nešlo. */
  const [asked, setAsked] = useState<{ name: string; refusal: string | null } | null>(null);
  if (!automation?.status.skills.includes(skill)) return null;
  const { run, log } = automation.status;
  const mine = asked?.name === name ? asked : null;
  if (isRunning && !mine) return null;
  const launching = run?.launching === name;
  return (
    <>
      {!isRunning && (
        <ActionButton
          busy={launching}
          busyText="Pouštím"
          disabled={run?.launching != null}
          onClick={async () => {
            setAsked({ name, refusal: null });
            const failure =
              (run && (await automation.stop())) ??
              (await automation.launch({
                skill,
                name,
                ...(product && { product }),
                ...(level && { level }),
              }));
            setAsked({ name, refusal: failure?.message ?? null });
          }}
        >
          {run && !run.launching ? "Zastavit hlídání a pustit" : "Pustit ve hře"}
        </ActionButton>
      )}
      <span role="status" className="launch-status">
        {launching && "Nech chvíli v klidu myš i klávesnici."}
        {mine && !run && !launching && (mine.refusal ?? log[0]?.text)}
        {mine && run && !launching && mine.refusal}
      </span>
    </>
  );
}
