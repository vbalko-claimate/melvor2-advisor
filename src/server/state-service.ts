import type { ActionAdvice, Measurement } from "../contracts/advice.js";
import type { CharacterSummary, ServerEvent } from "../contracts/api.js";
import type { GameData, GameDataResult } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import type { SaveReadResult } from "../contracts/save.js";
import { linkState } from "../engine/link-state.js";
import { skillAdvice } from "../engine/skill-advice.js";
import { corrections, type Lesson, learn } from "../measurement/learning.js";
import type { LessonStore } from "../measurement/lesson-store.js";
import { SpeedMeter, type SpeedSample } from "../measurement/speed-meter.js";
import { decodeState, type SaveLocation } from "../save-reader/index.js";

/** Kolikrát po sobě musí save chybět, než to appka ohlásí. Hra ho při ukládání vyměňuje. */
const MISSING_LIMIT = 3;

export interface StateSources {
  findSaves(): Promise<SaveLocation[]>;
  readSave(path: string): Promise<SaveReadResult>;
  loadGameData(): Promise<GameDataResult>;
  /** Bez úložiště si appka zkušenosti pamatuje jen do vypnutí. */
  lessons?: LessonStore;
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
  /** Zkušenosti z měření podle postavy a otisk dat, ke kterým patří. */
  #lessons = new Map<string, Lesson[]>();
  #lessonsFor: string | null = null;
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
    await this.#loadLessons();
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
    const state = this.#link(character.state);
    const learned = corrections(this.#lessons.get(state.characterId) ?? []);
    return { status: "ready", state: { ...state, corrections: learned } };
  }

  /** Naměřené rychlosti od spuštění serveru. */
  measurements(characterId: string): Measurement[] {
    return this.#characters.get(characterId)?.meter.measurements() ?? [];
  }

  #link(state: GameState): GameState {
    const data = this.gameData;
    return data ? linkState(state, data) : state;
  }

  /** Aktualizace hry může změnit pravidla, takže se zkušenosti načtou jen ke stejným datům. */
  async #loadLessons(): Promise<void> {
    const fingerprint = this.gameData?.sourceFingerprint;
    if (!fingerprint || fingerprint === this.#lessonsFor) return;
    this.#lessonsFor = fingerprint;
    this.#lessons = new Map();
    try {
      this.#lessons = (await this.#sources.lessons?.load(fingerprint)) ?? new Map();
    } catch (error) {
      reportStorage("načíst", error);
    }
  }

  async #learn(characterId: string, sample: SpeedSample, msPerCompletion: number): Promise<void> {
    const { skill, recipe, xp, durationMs, expected } = sample;
    if (!expected || !this.#lessonsFor) return;
    const lesson: Lesson = {
      skill,
      recipe,
      measuredXp: xp,
      expectedXp: (expected * durationMs) / 3_600_000,
      completions: durationMs / msPerCompletion,
    };
    this.#lessons.set(characterId, learn(this.#lessons.get(characterId) ?? [], lesson));
    try {
      await this.#sources.lessons?.save(this.#lessonsFor, this.#lessons);
    } catch (error) {
      reportStorage("uložit", error);
    }
  }

  /** Výpočet běžící akce bez oprav, se kterým se porovná měření. */
  #expected(state: GameState): ActionAdvice | null {
    const data = this.gameData;
    const { entity, recipe } = state.activeAction ?? {};
    if (!data || !entity || !recipe) return null;
    const advice = skillAdvice(state, data, entity, "xpPerHour");
    return advice?.actions.find((entry) => entry.recipe === recipe) ?? null;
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
    const expected = this.#expected(linked);
    const sample = character.meter.record(linked, expected?.xpPerHour.result ?? null);
    if (sample && expected) await this.#learn(characterId, sample, expected.msPerCompletion);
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

/** Učení je navíc, takže kvůli disku nesmí spadnout sledování savů. */
function reportStorage(action: string, error: unknown): void {
  const code = (error as NodeJS.ErrnoException).code ?? "chyba";
  console.error(`Zkušenosti z měření nejde ${action}:`, code);
}

function eventOf({ state, problem }: Character): ServerEvent | null {
  if (!state) return null;
  const { savedAt } = state;
  return problem
    ? { type: "state-stale", savedAt, reason: problem }
    : { type: "state-changed", savedAt };
}
