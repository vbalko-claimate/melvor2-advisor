import type { Measurement } from "../contracts/advice.js";
import type { CharacterSummary, ServerEvent } from "../contracts/api.js";
import type { GameData, GameDataResult } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import type { SaveReadResult } from "../contracts/save.js";
import { linkState } from "../engine/link-state.js";
import { skillAdvice } from "../engine/skill-advice.js";
import { SpeedMeter } from "../measurement/speed-meter.js";
import { decodeState, type SaveLocation } from "../save-reader/index.js";

/** Kolikrát po sobě musí save chybět, než to appka ohlásí. Hra ho při ukládání vyměňuje. */
const MISSING_LIMIT = 3;

export interface StateSources {
  findSaves(): Promise<SaveLocation[]>;
  readSave(path: string): Promise<SaveReadResult>;
  loadGameData(): Promise<GameDataResult>;
}

interface Character {
  /** Poslední platný stav. Null, dokud se nepovede první čtení. */
  state: GameState | null;
  /** Důvod, proč je stav zastaralý. */
  problem: string | null;
  modifiedAt: number;
  missing: number;
  meter: SpeedMeter;
}

export type StateLookup =
  | { status: "ready"; state: GameState }
  | { status: "not-ready"; reason: string }
  | { status: "no-saves" }
  | { status: "unknown-character" }
  | { status: "ambiguous" };

type Listener = (characterId: string, event: ServerEvent) => void;

/** Sleduje savy a drží poslední platný stav každé postavy. */
export class StateService {
  readonly #sources: StateSources;
  readonly #characters = new Map<string, Character>();
  readonly #listeners = new Set<Listener>();
  #gameData: GameDataResult | null = null;
  #timer: NodeJS.Timeout | null = null;
  #running = false;

  constructor(sources: StateSources) {
    this.#sources = sources;
  }

  get gameData(): GameData | null {
    return this.#gameData?.ok ? this.#gameData.data : null;
  }

  async start(intervalMs = 1000): Promise<void> {
    this.#running = true;
    const tick = async () => {
      try {
        await this.refresh();
      } catch (error) {
        console.error("Kontrola savů selhala:", (error as NodeJS.ErrnoException).code ?? "chyba");
      }
      if (this.#running) this.#timer = setTimeout(tick, intervalMs);
    };
    await tick();
  }

  stop(): void {
    this.#running = false;
    if (this.#timer) clearTimeout(this.#timer);
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async refresh(): Promise<void> {
    this.#gameData = await this.#sources.loadGameData();
    const found = new Set<string>();
    for (const location of await this.#sources.findSaves()) {
      if (found.has(location.characterId)) continue; // Stejná postava ve starším účtu.
      found.add(location.characterId);
      await this.#update(location);
    }
    for (const [id, character] of this.#characters) {
      if (found.has(id)) continue;
      character.missing++;
      if (character.missing === MISSING_LIMIT) {
        character.modifiedAt = -1;
        this.#setProblem(id, character, "Soubor se savem zmizel.");
      }
    }
  }

  characters(): CharacterSummary[] {
    return [...this.#characters.values()]
      .flatMap(({ state }) => state ?? [])
      .map(({ characterId, characterName, savedAt }) => ({ characterId, characterName, savedAt }))
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  /** Bez ID vrátí jedinou postavu. */
  lookup(characterId: string | null): StateLookup {
    if (this.#characters.size === 0) return { status: "no-saves" };
    if (!characterId && this.#characters.size > 1) return { status: "ambiguous" };
    const character = characterId
      ? this.#characters.get(characterId)
      : this.#characters.values().next().value;
    if (!character) return { status: "unknown-character" };
    if (!character.state) {
      return { status: "not-ready", reason: character.problem ?? "Save se ještě načítá." };
    }
    return { status: "ready", state: this.#link(character.state) };
  }

  /** Naměřené rychlosti od spuštění serveru. */
  measurements(characterId: string): Measurement[] {
    return this.#characters.get(characterId)?.meter.measurements() ?? [];
  }

  #link(state: GameState): GameState {
    const data = this.gameData;
    return data ? linkState(state, data) : state;
  }

  /** Spočtená rychlost běžící akce, se kterou se porovná měření. */
  #expectedSpeed(state: GameState): number | null {
    const data = this.gameData;
    const { entity, recipe } = state.activeAction ?? {};
    if (!data || !entity || !recipe) return null;
    const advice = skillAdvice(state, data, entity, "xpPerHour");
    const action = advice?.actions.find((entry) => entry.recipe === recipe);
    return action?.xpPerHour.result ?? null;
  }

  /** Aktuální situace jako událost, aby ji nově připojený klient nezmeškal. */
  currentEvent(characterId: string): ServerEvent | null {
    const character = this.#characters.get(characterId);
    return character ? eventOf(character) : null;
  }

  async #update({ characterId, path, modifiedAt }: SaveLocation): Promise<void> {
    let character = this.#characters.get(characterId);
    if (!character) {
      character = {
        state: null,
        problem: null,
        modifiedAt: -1,
        missing: 0,
        meter: new SpeedMeter(),
      };
      this.#characters.set(characterId, character);
    }
    character.missing = 0;
    if (character.modifiedAt === modifiedAt.getTime()) return;

    const result = await this.#sources.readSave(path);
    if (!result.ok) {
      // Čas se neuloží, takže se čtení při další kontrole zopakuje.
      this.#setProblem(characterId, character, result.error.message);
      return;
    }
    character.modifiedAt = modifiedAt.getTime();
    character.state = decodeState(result.save, result.diagnostics);
    character.problem = null;
    const linked = this.#link(character.state);
    character.meter.record(linked, this.#expectedSpeed(linked));
    this.#emit(characterId, character);
  }

  #setProblem(characterId: string, character: Character, problem: string): void {
    if (character.problem === problem) return;
    character.problem = problem;
    this.#emit(characterId, character);
  }

  #emit(characterId: string, character: Character): void {
    const event = eventOf(character);
    if (event) for (const listener of this.#listeners) listener(characterId, event);
  }
}

function eventOf({ state, problem }: Character): ServerEvent | null {
  if (!state) return null;
  const { savedAt } = state;
  return problem
    ? { type: "state-stale", savedAt, reason: problem }
    : { type: "state-changed", savedAt };
}
