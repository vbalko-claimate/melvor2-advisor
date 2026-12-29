import { Worker } from "node:worker_threads";
import { type Report, silent } from "../engine/progress.js";
import type { CombatRunner } from "./combat-service.js";
import type { CombatRequest, CombatResult, CombatTask } from "./combat-tasks.js";

type Reply =
  | { progress: string }
  | { ok: true; result: CombatResult<CombatTask> }
  | { ok: false; name: string };

/** Počítá v samostatném vlákně, aby server mezitím odpovídal. Vždy jen jednu úlohu. */
export class CombatThread implements CombatRunner {
  #worker: Worker | null = null;

  run(request: CombatRequest, report: Report = silent): Promise<CombatResult<CombatTask>> {
    const worker = this.#worker ?? this.#start();
    return new Promise((resolve, reject) => {
      const finish = () => {
        worker.off("message", onMessage);
        worker.off("error", onFailure);
        worker.off("exit", onFailure);
      };
      const onMessage = (reply: Reply) => {
        if ("progress" in reply) return report(reply.progress);
        finish();
        if (reply.ok) resolve(reply.result);
        else reject(new Error(`Výpočet boje selhal: ${reply.name}`));
      };
      const onFailure = () => {
        finish();
        reject(new Error("Vlákno s výpočtem boje skončilo."));
      };
      worker.on("message", onMessage);
      worker.on("error", onFailure);
      worker.on("exit", onFailure);
      worker.postMessage(request);
    });
  }

  async stop(): Promise<void> {
    await this.#worker?.terminate();
    this.#worker = null;
  }

  #start(): Worker {
    const worker = new Worker(new URL("./combat-worker.js", import.meta.url));
    // Pád mimo výpočet nesmí shodit server, příští úloha si pustí nové vlákno.
    const drop = () => {
      if (this.#worker === worker) this.#worker = null;
    };
    worker.on("error", drop);
    worker.on("exit", drop);
    this.#worker = worker;
    return worker;
  }
}
