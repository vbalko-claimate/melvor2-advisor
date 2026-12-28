import { brotliCompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { BinaryReadError } from "../src/binary/binary-reader.js";
import { parseRawSave, parseSaveFile } from "../src/save-reader/parse-save.js";
import {
  BinaryWriter,
  CHARACTER_ID,
  SAVED_AT,
  writeRawSave,
  writeSave,
} from "./support/save-writer.js";

describe("parseSaveFile", () => {
  it("přečte hlavičku, entity a běžící akci", () => {
    const result = parseSaveFile(writeSave());
    if (!result.ok) throw new Error(result.error.message);
    expect(result.diagnostics).toEqual([]);
    expect(result.save.header).toEqual({
      characterId: CHARACTER_ID,
      characterName: "Žofie",
      savedAt: SAVED_AT,
      activityName: "Mining",
      actionName: "Gold Ore",
      totalLevel: 12,
    });
    expect([...result.save.entities.keys()]).toEqual([
      "MelvorBase:Mining",
      "MelvorBase:Bank",
      "MelvorBase:Combat",
    ]);
    const mining = result.save.entities.get("MelvorBase:Mining");
    expect(mining?.components.get("Milestones")).toHaveLength(0);
    expect(mining?.tail).toHaveLength(1);
    expect(result.save.active).toEqual({ entity: "MelvorBase:Mining", component: "Action" });
  });

  it("přijme stream bez ukončení", () => {
    const file = writeSave();
    expect(parseSaveFile(file.subarray(0, file.length - 1)).ok).toBe(true);
  });

  it("u neznámé verze varuje, ale save přečte", () => {
    const result = parseSaveFile(writeSave({ version: 99 }));
    expect(result.ok && result.diagnostics.map(({ code }) => code)).toEqual([
      "UNKNOWN_SAVE_VERSION",
    ]);
  });

  it("dlouhé názvy mají délku ve více bajtech", () => {
    const name = "ž".repeat(200);
    const result = parseSaveFile(writeSave({ name }));
    expect(result.ok && result.save.header.characterName).toBe(name);
  });

  it("bez běžící akce vrátí null", () => {
    const result = parseSaveFile(writeSave({ activeEntity: null }));
    expect(result.ok && result.save.active).toBeNull();
  });

  it.each([
    ["prázdný soubor", Buffer.alloc(0)],
    ["náhodná data", Buffer.from("tohle není save")],
    ["uříznutá struktura", brotliCompressSync(writeRawSave().subarray(0, 200))],
  ])("odmítne %s a dovolí opakování", (_, file) => {
    const result = parseSaveFile(file);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.retryable).toBe(true);
  });
});

describe("parseRawSave", () => {
  it("uříznutí na libovolném místě skončí řízeně", () => {
    const raw = writeRawSave();
    for (let length = 0; length < raw.length; length++) {
      try {
        parseRawSave(raw.subarray(0, length));
      } catch (error) {
        expect(error).toBeInstanceOf(BinaryReadError);
      }
    }
  });

  it("odmítne zápornou délku entity", () => {
    const header = writeRawSave({ entities: {}, activeEntity: null });
    const beforeCount = header.subarray(0, header.length - 37 - 4 - 4);
    const broken = new BinaryWriter().bytes(beforeCount).int32(1).string("X:Y").int32(-5).build();
    expect(() => parseRawSave(broken)).toThrow(BinaryReadError);
  });
});
