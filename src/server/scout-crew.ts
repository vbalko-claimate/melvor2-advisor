import { availableParallelism } from "node:os";
import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads";
import type { GearReport } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import type { Crew } from "../engine/enemies.js";

/** Vedle výpočtu běží i hra, takže se nikdy nezabere víc než polovina jader. */
const HELPERS = Math.min(4, Math.floor(availableParallelism() / 2));
/** Jeden nepřítel trvá zlomek vteřiny. Když se tak dlouho nic nestane, pomocníci nepracují. */
const STUCK_MS = 5_000;

export interface CrewWork {
  state: GameState;
  data: GameData;
  enemies: readonly GameId[];
  /** [další nepřítel na řadě, kolik jich je hotových] */
  counters: Int32Array;
}

export type CrewReply = { enemy: GameId; report: GearReport | null };

/**
 * Prozkoumá nepřátele ve více vláknech najednou a počká na ně. Výpočet plánu jde po krocích,
 * které na sebe navazují, proto čeká celé vlákno. Co pomocníci nestihnou, dopočítá si samo.
 */
export const scoutCrew: Crew = (state, data, enemies) => {
  const reports = new Map<GameId, GearReport | null>();
  if (HELPERS < 2) return reports;
  const counters = new Int32Array(new SharedArrayBuffer(8));
  const work: CrewWork = { state, data, enemies, counters };
  const channels = Array.from({ length: HELPERS }, () => new MessageChannel());
  const workers = channels.map(({ port2: port }) => {
    const worker = new Worker(new URL("./scout-worker.js", import.meta.url), {
      workerData: { ...work, port },
      transferList: [port],
    });
    // Bez posluchače by pád pomocníka shodil i vlákno s plánem.
    worker.on("error", () => {});
    return worker;
  });
  for (let done = 0; done < enemies.length; ) {
    if (Atomics.wait(counters, 1, done, STUCK_MS) === "timed-out") break;
    done = Atomics.load(counters, 1);
  }
  for (const { port1: port } of channels) {
    for (let next = receiveMessageOnPort(port); next; next = receiveMessageOnPort(port)) {
      const { enemy, report } = next.message as CrewReply;
      reports.set(enemy, report);
    }
    port.close();
  }
  for (const worker of workers) worker.terminate();
  return reports;
};
