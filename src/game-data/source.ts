/** Zdrojový objekt nemá očekávaný tvar. */
export class SourceShapeError extends Error {
  override name = "SourceShapeError";
}

/** Čte pole z neznámého JSON a hlídá jejich typ. */
export class Source {
  readonly #value: Record<string, unknown>;
  readonly #path: string;

  constructor(value: unknown, path = "") {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new SourceShapeError(`${path || "kořen"}: očekávám objekt`);
    }
    this.#value = value as Record<string, unknown>;
    this.#path = path;
  }

  keys(): string[] {
    return Object.keys(this.#value);
  }

  has(key: string): boolean {
    return this.#value[key] !== undefined && this.#value[key] !== null;
  }

  string(key: string): string {
    const value = this.#value[key];
    if (typeof value !== "string") throw this.#error(key, "text");
    return value;
  }

  number(key: string): number {
    const value = this.#value[key];
    if (typeof value !== "number" || !Number.isFinite(value)) throw this.#error(key, "číslo");
    return value;
  }

  isTrue(key: string): boolean {
    return this.#value[key] === true;
  }

  /** ID, nebo `null`, pokud je v poli něco jiného. */
  idOrNull(key: string): string | null {
    const value = this.#value[key];
    return typeof value === "string" && value.includes(":") ? value : null;
  }

  object(key: string): Source {
    return new Source(this.#value[key], this.#join(key));
  }

  optional(key: string): Source | null {
    return this.has(key) ? this.object(key) : null;
  }

  /** Chybějící pole a null se berou jako prázdný seznam. */
  objects(key: string): Source[] {
    return this.#array(key).map(
      (value, index) => new Source(value, `${this.#join(key)}[${index}]`),
    );
  }

  strings(key: string): string[] {
    return this.#array(key).map((value) => {
      if (typeof value !== "string") throw this.#error(key, "seznam textů");
      return value;
    });
  }

  numbers(key: string): number[] {
    return this.#array(key).map((value) => {
      if (typeof value !== "number") throw this.#error(key, "seznam čísel");
      return value;
    });
  }

  length(key: string): number {
    return this.#array(key).length;
  }

  #array(key: string): unknown[] {
    if (!this.has(key)) return [];
    const value = this.#value[key];
    if (!Array.isArray(value)) throw this.#error(key, "seznam");
    return value;
  }

  #join(key: string): string {
    return this.#path ? `${this.#path}.${key}` : key;
  }

  #error(key: string, expected: string): SourceShapeError {
    return new SourceShapeError(`${this.#join(key)}: očekávám ${expected}`);
  }
}
