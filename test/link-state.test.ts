import { describe, expect, it } from "vitest";
import { linkState } from "../src/engine/link-state.js";
import { normalizeGameData } from "../src/game-data/normalize.js";
import { decodeState } from "../src/save-reader/decode-state.js";
import { parseRawSave } from "../src/save-reader/parse-save.js";
import { id, sourceData } from "./support/game-data-source.js";
import { writeRawSave } from "./support/save-writer.js";

describe("linkState", () => {
  const data = normalizeGameData(sourceData(), "test");
  const state = decodeState(parseRawSave(writeRawSave()));
  const running = (name: string) => ({
    ...state,
    activeAction: { entity: id("Mining"), name, recipe: null },
  });

  it("dohledá recept běžící akce ve správném skillu", () => {
    expect(linkState(running("Gem Vein"), data).activeAction?.recipe).toBe(id("Gem"));
  });

  it("neznámý název nechá bez receptu", () => {
    expect(linkState(running("Gem"), data).activeAction?.recipe).toBeNull();
  });

  it("každý neznámý předmět ohlásí jednou", () => {
    const { diagnostics } = linkState(state, data);
    const paths = diagnostics.map(({ path }) => path);
    expect(paths).toContain(id("WillowBoomerang"));
    expect(new Set(paths).size).toBe(paths.length);
  });
});
