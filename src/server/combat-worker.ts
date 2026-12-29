import { parentPort } from "node:worker_threads";
import { type CombatRequest, CombatTasks } from "./combat-tasks.js";

const tasks = new CombatTasks();

/** Odejde hned, i když výpočet vlákno ještě drží. */
const report = (progress: string) => parentPort?.postMessage({ progress });

parentPort?.on("message", (request: CombatRequest) => {
  try {
    parentPort?.postMessage({ ok: true, result: tasks.run(request, report) });
  } catch (error) {
    // Text chyby může obsahovat cestu nebo obsah savu, ven jde jen její typ.
    parentPort?.postMessage({ ok: false, name: error instanceof Error ? error.name : "neznámá" });
  }
});
