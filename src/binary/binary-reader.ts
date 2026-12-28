/** Chyba struktury dat. Zpráva neobsahuje obsah savu. */
export class BinaryReadError extends Error {
  override name = "BinaryReadError";
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** Čte little-endian data a hlídá, aby nikdy nepřekročil konec bloku. */
export class BinaryReader {
  readonly #bytes: Uint8Array;
  readonly #view: DataView;
  #offset = 0;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return this.#bytes.byteLength - this.#offset;
  }

  uint8(): number {
    return this.#view.getUint8(this.#advance(1));
  }

  int32(): number {
    return this.#view.getInt32(this.#advance(4), true);
  }

  uint64(): bigint {
    return this.#view.getBigUint64(this.#advance(8), true);
  }

  float64(): number {
    return this.#view.getFloat64(this.#advance(8), true);
  }

  /** Celé číslo, které se bezpečně vejde do `number`. */
  int64AsNumber(): number {
    const value = Number(this.#view.getBigInt64(this.#advance(8), true));
    if (!Number.isSafeInteger(value)) throw new BinaryReadError("Číslo je mimo bezpečný rozsah.");
    return value;
  }

  /** Počet nebo délka: záporná hodnota je vždy chyba. */
  count(): number {
    const value = this.int32();
    if (value < 0) throw new BinaryReadError("Počet nebo délka je záporná.");
    return value;
  }

  bytes(length: number): Uint8Array {
    const start = this.#advance(length);
    return this.#bytes.subarray(start, start + length);
  }

  rest(): Uint8Array {
    return this.bytes(this.remaining);
  }

  /** UTF-8 text s délkou v bajtech uloženou jako 7bitový varint. */
  string(): string {
    const bytes = this.bytes(this.#varint());
    try {
      return utf8.decode(bytes);
    } catch {
      throw new BinaryReadError("Text není platné UTF-8.");
    }
  }

  #varint(): number {
    let value = 0;
    for (let shift = 0; shift < 28; shift += 7) {
      const byte = this.uint8();
      value |= (byte & 0x7f) << shift;
      if (byte < 0x80) return value;
    }
    throw new BinaryReadError("Délka textu je příliš velká.");
  }

  #advance(length: number): number {
    if (length > this.remaining) throw new BinaryReadError("Data končí dřív, než mají.");
    const start = this.#offset;
    this.#offset += length;
    return start;
  }
}
