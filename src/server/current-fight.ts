import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import type { RunEstimate } from "../measurement/run-log.js";
import type { CombatService } from "./combat-service.js";

/** Co čekat od souboje v tom, co má hráč na sobě. Save uvádí jen název nepřítele. */
export async function currentFight(
  combat: CombatService,
  state: GameState,
  data: GameData,
  name: string,
): Promise<RunEstimate | null> {
  const enemies = [...data.enemies.values()].filter((enemy) => enemy.name === name);
  const [enemy] = enemies;
  if (!enemy || enemies.length > 1) return null;
  const report = await combat.compute(state, data, { type: "gear", enemy: enemy.id });
  if (!report?.current?.fight.winnable) return null;
  // Zásoby appka počítá jen k doporučeným sestavám, takže je zná, když hráč jednu z nich nosí.
  const worn = report.styles.find(({ changes }) => changes.length === 0);
  // Postava jí jen nasazené jídlo.
  const idle = report.idle.find(({ style }) => style === worn?.style);
  const lasts = Math.min(
    idle?.wornFood?.lastsForMs ?? Infinity,
    worn?.supplies?.lastsForMs ?? Infinity,
    // Bez modlitby, na které stojí bezpečí, by postava nemusela přežít.
    idle?.aidsLastMs ?? Infinity,
  );
  return {
    perHour: report.current.fight.experiencePerHour.filter(({ value }) => value > 0),
    lastsForMs: Number.isFinite(lasts) ? lasts : null,
  };
}
