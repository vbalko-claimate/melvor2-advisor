import type { ActionAdvice, Measurement, RunAlert, RunCheck } from "../contracts/advice.js";
import type { CharacterSummary, ServerEvent } from "../contracts/api.js";
import type { GameData, GameDataResult } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import type { SaveReadResult } from "../contracts/save.js";
import { COMBAT } from "../engine/fighters.js";
import { linkState } from "../engine/link-state.js";
import { skillAdvice } from "../engine/skill-advice.js";
import { corrections, type Lesson, learn } from "../measurement/learning.js";
import type { LessonStore } from "../measurement/lesson-store.js";
import { alertFor } from "../measurement/run-alert.js";
import { checkRun } from "../measurement/run-check.js";
import { type Run, type RunEstimate, type RunHistory, RunLog } from "../measurement/run-log.js";
import type { RunStore } from "../measurement/run-store.js";
import { SpeedMeter, type SpeedSample } from "../measurement/speed-meter.js";
import { decodeState, type SaveLocation } from "../save-reader/index.js";

/** Kolikrát po sobě musí save chybět, než to appka ohlásí. Hra ho při ukládání vyměňuje. */
const MISSING_LIMIT = 3;
/** Výpočet souboje trvá vteřiny, takže se kvůli krátkému zastavení nespouští. */
const FIGHT_ESTIMATE_AFTER_MS = 60_000;
/** Dlouhý běh se průběžně zapisuje, aby přežil vypnutí appky. */
const RUN_SAVE_MS = 60_000;

export interface StateSources {
  findSaves(): Promise<SaveLocation[]>;
  readSave(path: string): Promise<SaveReadResult>;
  loadGameData(): Promise<GameDataResult>;
  /** Bez úložiště si appka zkušenosti pamatuje jen do vypnutí. */
  lessons?: LessonStore;
  /** Bez úložiště appka zapomene běhy při vypnutí. */
  runs?: RunStore;
  /** Co čekat od souboje v současném vybavení. */
  estimateFight?(state: GameState, data: GameData, name: string): Promise<RunEstimate | null>;
}

interface Character {
  /** Poslední platný stav. Null, dokud se nepovede první čtení. */
  state: GameState | null;
  /** Důvod, proč je stav zastaralý. */
  problem: string | null;
  modifiedAt: number;
  missing: number;
  meter: SpeedMeter;
  runs: RunLog;
  /** Souboj, ke kterému ještě chybí odhad, a stav na jeho začátku. */
  awaiting: { run: Run; state: GameState } | null;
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
  /** Uložené běhy. Null, dokud se nenačtou. */
  #runs: Map<string, RunHistory> | null = null;
  #runsSavedAt = 0;
  #runsWriting: Promise<void> = Promise.resolve();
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
    this.#runs ??= await this.#loadRuns();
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
    return { status: "ready", state: this.#corrected(this.#link(character.state)) };
  }

  /** Dlouhé běhy proti odhadu, od nejnovějšího. */
  runs(characterId: string): RunCheck[] {
    return this.#characters.get(characterId)?.runs.long().map(checkRun) ?? [];
  }

  /** Jestli by se měl hráč vrátit ke hře. */
  alert(characterId: string): RunAlert | null {
    const character = this.#characters.get(characterId);
    if (!character?.state) return null;
    const { open } = character.runs.history;
    const action = this.#expected(this.#corrected(this.#link(character.state)));
    const estimated = open?.estimate?.lastsForMs;
    // U skillu jde zásoby spočítat znovu, u souboje se odečte uplynulý čas od odhadu.
    const fightLeft = estimated == null || !open ? null : Math.max(0, estimated - open.ranMs);
    const remainingMs = action ? (action.supplies?.lastsForMs ?? null) : fightLeft;
    return alertFor(character.runs.history, character.state.savedAt, remainingMs);
  }

  #corrected(state: GameState): GameState {
    return { ...state, corrections: corrections(this.#lessons.get(state.characterId) ?? []) };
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

  async #loadRuns(): Promise<Map<string, RunHistory>> {
    try {
      return (await this.#sources.runs?.load()) ?? new Map();
    } catch (error) {
      reportStorage("načíst", error);
      return new Map();
    }
  }

  /** Zápisy jdou po jednom, aby si nepřepsaly rozepsaný soubor. */
  #saveRuns(): Promise<void> {
    this.#runsWriting = this.#runsWriting.then(() => this.#writeRuns());
    return this.#runsWriting;
  }

  async #writeRuns(): Promise<void> {
    this.#runsSavedAt = Date.now();
    const histories = [...this.#characters].map(([id, { runs }]) => [id, runs.history] as const);
    try {
      await this.#sources.runs?.save(new Map([...(this.#runs ?? []), ...histories]));
    } catch (error) {
      reportStorage("uložit", error);
    }
  }

  /** Zapíše, jak dlouho běží současná akce, a na začátku si k ní poznamená odhad. */
  async #trackRun(character: Character, linked: GameState): Promise<void> {
    const state = this.#corrected(linked);
    const { started, closed } = character.runs.record(state);
    if (started) {
      character.awaiting = null;
      const action = this.#expected(state);
      if (action) {
        started.estimate = {
          perHour: [{ skill: action.skill, value: action.xpPerHour.result }],
          lastsForMs: action.supplies?.lastsForMs ?? null,
        };
      } else if (started.entity === COMBAT) {
        character.awaiting = { run: started, state };
      }
    }
    if (character.awaiting && character.awaiting.run.ranMs >= FIGHT_ESTIMATE_AFTER_MS) {
      this.#estimateFight(character.awaiting);
      character.awaiting = null;
    }
    const isDue = Date.now() - this.#runsSavedAt >= RUN_SAVE_MS;
    if (started || closed || isDue) await this.#saveRuns();
  }

  /** Běží na pozadí, sledování savů na něj nečeká. */
  async #estimateFight({ run, state }: NonNullable<Character["awaiting"]>): Promise<void> {
    const data = this.gameData;
    if (!data) return;
    try {
      run.estimate = (await this.#sources.estimateFight?.(state, data, run.name)) ?? null;
      await this.#saveRuns();
    } catch {
      console.error("Odhad souboje k běhu se nepodařilo spočítat.");
    }
  }

  /** Výpočet běžící akce. Měření se porovnává s výpočtem bez oprav, běh s opravami. */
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
        runs: new RunLog(this.#runs?.get(characterId)),
        awaiting: null,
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
    await this.#trackRun(character, linked);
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
  console.error(`Výsledky měření nejde ${action}:`, code);
}

function eventOf({ state, problem }: Character): ServerEvent | null {
  if (!state) return null;
  const { savedAt } = state;
  return problem
    ? { type: "state-stale", savedAt, reason: problem }
    : { type: "state-changed", savedAt };
}
