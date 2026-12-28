import { createHash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import { BinaryReader } from "../binary/binary-reader.js";

/** Balík nejde přečíst. Zpráva neobsahuje cestu. */
export class PckError extends Error {
  override name = "PckError";
}

const SUPPORTED_FORMAT = 4;
const HEADER_BYTES = 40;
const MAX_DIRECTORY_BYTES = 64 * 1024 * 1024;
const MAX_FILE_BYTES = 256 * 1024 * 1024;
const ENCRYPTED = 1;
const RELATIVE_OFFSETS = 2;

/** Vytáhne jeden soubor z balíku Godot. Zbytek balíku nečte. */
export async function readPckFile(pckPath: string, wanted: string): Promise<Buffer> {
  const file = await open(pckPath, "r");
  try {
    const { size } = await file.stat();
    if (size < HEADER_BYTES) throw new PckError("Soubor je na datový balík příliš krátký.");
    const header = new BinaryReader(await readRange(file, 0, HEADER_BYTES));
    if (Buffer.from(header.bytes(4)).toString("latin1") !== "GDPC") {
      throw new PckError("Soubor není datový balík Godot.");
    }
    const format = header.int32();
    if (format !== SUPPORTED_FORMAT) throw new PckError(`Formát balíku ${format} neumím číst.`);
    header.bytes(12); // Verze Godotu.
    const flags = header.int32();
    if (flags & ENCRYPTED) throw new PckError("Adresář balíku je šifrovaný.");
    const storedBase = header.int64AsNumber();
    const base = flags & RELATIVE_OFFSETS ? storedBase : 0;
    const directoryStart = header.int64AsNumber();
    const directorySize = size - directoryStart;
    if (directoryStart < HEADER_BYTES || directorySize < 4 || directorySize > MAX_DIRECTORY_BYTES) {
      throw new PckError("Adresář balíku má neplatnou polohu.");
    }

    const directory = new BinaryReader(await readRange(file, directoryStart, directorySize));
    const count = directory.count();
    for (let index = 0; index < count; index++) {
      const path = Buffer.from(directory.bytes(directory.count())).toString("utf8");
      const offset = base + directory.int64AsNumber();
      const length = directory.int64AsNumber();
      const checksum = Buffer.from(directory.bytes(16));
      const fileFlags = directory.int32();
      if (path.replace(/\0+$/, "").replace(/^res:\/\//, "") !== wanted) continue;

      if (fileFlags & ENCRYPTED) throw new PckError("Herní data jsou šifrovaná.");
      if (offset < 0 || length < 0 || length > MAX_FILE_BYTES || offset + length > size) {
        throw new PckError("Herní data mají v balíku neplatnou polohu.");
      }
      const content = await readRange(file, offset, length);
      if (!createHash("md5").update(content).digest().equals(checksum)) {
        throw new PckError("Herní data nesouhlasí s kontrolním součtem.");
      }
      return content;
    }
    throw new PckError("Herní data v balíku nejsou.");
  } finally {
    await file.close();
  }
}

async function readRange(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await file.read(buffer, done, length - done, position + done);
    if (bytesRead === 0) throw new PckError("Balík končí dřív, než má.");
    done += bytesRead;
  }
  return buffer;
}
