import type { FightOption, WantedFights } from "../contracts/advice.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { beltOf } from "../engine/aids.js";
import type { CombatService } from "./combat-service.js";

/** Hledání soubojů trvá vteřiny, proto se s každým savem neopakuje. */
const REFRESH_MS = 5 * 60_000;

interface Entry {
  key: string;
  savedAt: number;
  options: Promise<FightOption[]>;
}

/** Drží souboje pro návrhy. Znovu je hledá po pěti minutách herních savů nebo po větší změně. */
export class FightCache {
  readonly #combat: CombatService;
  readonly #entries = new Map<string, Entry>();

  constructor(combat: CombatService) {
    this.#combat = combat;
  }

  options(state: GameState, data: GameData, wanted: WantedFights): Promise<FightOption[]> {
    const { characterId, equipment, skills, food, spell, stances, prayers } = state;
    const worn = equipment.map(({ slot, item }) => [slot, item]);
    const belt = beltOf(state).map(({ slot, item }) => [slot, item]);
    // Vyšší level může odemknout vybavení i oblast.
    const levels = skills.map(({ level }) => level);
    const key = JSON.stringify([
      data.sourceFingerprint,
      worn,
      food,
      spell,
      stances,
      prayers,
      belt,
      levels,
      wanted,
    ]);
    const savedAt = Date.parse(state.savedAt);
    const known = this.#entries.get(characterId);
    if (known?.key === key && Math.abs(savedAt - known.savedAt) < REFRESH_MS) return known.options;
    // Výsledek poslouží i dalším dotazům, takže se neruší s tím, kdo se ptal první.
    const options = this.#combat.compute(state, data, { type: "fights", wanted });
    const entry = { key, savedAt, options };
    this.#entries.set(characterId, entry);
    options.catch(() => {
      if (this.#entries.get(characterId) === entry) this.#entries.delete(characterId);
    });
    return options;
  }
}
