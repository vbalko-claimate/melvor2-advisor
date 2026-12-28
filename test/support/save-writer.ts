import { brotliCompressSync } from "node:zlib";

/** Skládá little-endian data ve stejném formátu, jaký čte `BinaryReader`. */
export class BinaryWriter {
  readonly #parts: Buffer[] = [];

  uint8(value: number): this {
    return this.#push(1, (buffer) => buffer.writeUInt8(value));
  }

  int32(value: number): this {
    return this.#push(4, (buffer) => buffer.writeInt32LE(value));
  }

  int64(value: bigint): this {
    return this.#push(8, (buffer) => buffer.writeBigInt64LE(value));
  }

  uint64(value: bigint): this {
    return this.#push(8, (buffer) => buffer.writeBigUInt64LE(value));
  }

  float64(value: number): this {
    return this.#push(8, (buffer) => buffer.writeDoubleLE(value));
  }

  bytes(value: Uint8Array): this {
    this.#parts.push(Buffer.from(value));
    return this;
  }

  string(value: string): this {
    const bytes = Buffer.from(value, "utf8");
    let length = bytes.length;
    while (length >= 0x80) {
      this.uint8((length & 0x7f) | 0x80);
      length >>>= 7;
    }
    return this.uint8(length).bytes(bytes);
  }

  /** Zapíše blok s délkou před ním. */
  block(write: (writer: BinaryWriter) => void): this {
    const inner = new BinaryWriter();
    write(inner);
    const bytes = inner.build();
    return this.int32(bytes.length).bytes(bytes);
  }

  build(): Buffer {
    return Buffer.concat(this.#parts);
  }

  #push(size: number, write: (buffer: Buffer) => void): this {
    const buffer = Buffer.alloc(size);
    write(buffer);
    this.#parts.push(buffer);
    return this;
  }
}

export type Component = (writer: BinaryWriter) => void;

export interface SyntheticSave {
  version?: number;
  name?: string;
  totalLevel?: number;
  entities?: Record<string, { components: Record<string, Component>; tail?: Uint8Array }>;
  activeEntity?: string | null;
}

/** GUID v pořadí bajtů, v jakém ho ukládá .NET. */
const GUID_BYTES = Uint8Array.from([
  0x33, 0x22, 0x11, 0x00, 0x55, 0x44, 0x77, 0x66, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff,
]);
export const CHARACTER_ID = "00112233-4455-6677-8899-aabbccddeeff";
export const SAVED_AT = "2026-01-02T03:04:05.000Z";

export function writeRawSave(save: SyntheticSave = {}): Buffer {
  const { entities = sampleEntities(), activeEntity = "MelvorBase:Mining" } = save;
  const ticks = BigInt(Date.parse(SAVED_AT)) * 10_000n + 621_355_968_000_000_000n;
  const writer = new BinaryWriter()
    .int32(save.version ?? 34)
    .bytes(GUID_BYTES)
    .string(save.name ?? "Žofie")
    .string("Test")
    .uint64(ticks | (1n << 63n))
    .string("Mining")
    .string("icon")
    .string("Gold Ore")
    .string("icon")
    .int32(save.totalLevel ?? 12)
    .bytes(new Uint8Array(17))
    .int32(Object.keys(entities).length);
  for (const [name, { components, tail }] of Object.entries(entities)) {
    writer.string(name).block((entity) => {
      entity.int32(Object.keys(components).length);
      for (const [component, write] of Object.entries(components)) {
        entity.string(component).block(write);
      }
      if (tail) entity.bytes(tail);
    });
  }
  if (activeEntity === null) writer.int32(0);
  else writer.int32(1).string(activeEntity).string("Action");
  return writer.bytes(new Uint8Array(37)).build();
}

export function writeSave(save?: SyntheticSave): Buffer {
  return brotliCompressSync(writeRawSave(save));
}

export function sampleEntities(): NonNullable<SyntheticSave["entities"]> {
  return {
    "MelvorBase:Mining": {
      components: {
        Experience: (w) => w.float64(1154.5),
        Milestones: () => {},
        Toolbelt: (w) =>
          w
            .int32(2)
            .string("MelvorBase:Pickaxe")
            .block((slot) => slot.int32(1).uint8(1).string("MelvorBase:IronPickaxe"))
            .string("MelvorBase:MiningHelmet")
            .block((slot) => slot.int32(-1).uint8(0))
            .int32(1)
            .string("MelvorBase:Loadout2")
            .block((loadout) =>
              loadout
                .int32(1)
                .string("MelvorBase:Pickaxe")
                .block((slot) => slot.int32(1).uint8(1).string("MelvorBase:SteelPickaxe")),
            ),
      },
      tail: Uint8Array.of(0),
    },
    "MelvorBase:Bank": {
      components: {
        Wallet: (w) => w.int32(1).int64(5_000_000_000n).string("MelvorBase:GoldPieces"),
        Inventory: (w) =>
          w
            .int32(0)
            .int32(2)
            .bytes(new Uint8Array(14))
            .int32(1)
            .int32(120)
            .bytes(new Uint8Array(2))
            .string("MelvorBase:GoldOre")
            .string("Vše")
            .int32(0)
            .uint8(1)
            .string("MelvorBase:HobgolbinChest")
            .bytes(new Uint8Array(14))
            .int32(1)
            .int32(7)
            .bytes(new Uint8Array(2))
            .string("MelvorBase:Coal")
            .string("Výroba")
            .int32(1)
            .bytes(Uint8Array.of(1, 1))
            .string("MelvorBase:Smithing")
            .uint8(0)
            .bytes(Uint8Array.of(1, 2, 3)),
      },
    },
    "MelvorBase:Combat": {
      components: {
        Equipment: (w) => {
          slots(w);
          w.int32(1).string("MelvorBase:Loadout2").block(slots);
        },
      },
    },
  };
}

function slots(writer: BinaryWriter): void {
  writer
    .int32(3)
    .string("MelvorBase:Weapon")
    .block((slot) => slot.int32(230).uint8(0).uint8(1).string("MelvorBase:WillowBoomerang"))
    .string("MelvorBase:Ammo")
    .block((slot) => slot.int32(-1).uint8(1).uint8(1).string("MelvorBase:WillowBoomerang"))
    .string("MelvorBase:Cape")
    .block((slot) => slot.int32(-1).uint8(0).uint8(0));
}
