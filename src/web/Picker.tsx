import { type KeyboardEvent, useId, useState } from "react";
import { type Searchable, search } from "./search.js";

/** Víc řádků najednou nikdo nepročte, rychlejší je psát dál. */
const VISIBLE = 60;

export interface PickerOption<T extends string> extends Searchable {
  id: T;
}

/** Výběr z dlouhého seznamu psaním. S `filter` jde seznam zúžit i na jednu skupinu. */
export function Picker<T extends string>({
  label,
  options,
  value,
  onChange,
  filter,
  empty = "Nic neodpovídá",
  required = false,
}: {
  label: string;
  options: PickerOption<T>[];
  value: T | null;
  onChange(id: T): void;
  /** Popisek filtru skupin a název pro položky bez skupiny. */
  filter?: { label: string; none: string } | undefined;
  empty?: string | undefined;
  required?: boolean;
}) {
  const id = useId();
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [group, setGroup] = useState("");
  const nameOf = (option: PickerOption<T>) => option.group ?? filter?.none ?? "";
  const groups = filter
    ? [...new Set(options.map(nameOf))].sort((a, b) =>
        a === filter.none ? 1 : b === filter.none ? -1 : a.localeCompare(b),
      )
    : [];
  // Po změně seznamu může vybraná skupina chybět.
  const chosenGroup = groups.includes(group) ? group : "";
  const selected = options.find((option) => option.id === value);
  const isOpen = query !== null;
  const found = isOpen
    ? search(
        options.filter((option) => !chosenGroup || nameOf(option) === chosenGroup),
        query,
      )
    : [];
  const visible = found.slice(0, VISIBLE);

  const open = () => {
    setQuery("");
    setActive(0);
  };
  const close = () => setQuery(null);
  const pick = (option: PickerOption<T>) => {
    onChange(option.id);
    close();
  };
  const move = (to: number) => {
    const next = Math.max(0, Math.min(visible.length - 1, to));
    setActive(next);
    document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (isOpen) move(active + (event.key === "ArrowDown" ? 1 : -1));
      else open();
    } else if (event.key === "Enter" && isOpen) {
      event.preventDefault();
      const option = visible[active];
      if (option) pick(option);
    } else if (event.key === "Escape") close();
  };

  return (
    <>
      {groups.length > 1 && filter && (
        <label>
          {filter.label}
          <select value={chosenGroup} onChange={(event) => setGroup(event.target.value)}>
            <option value="">Všechno</option>
            {groups.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="picker">
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          required={required}
          aria-expanded={isOpen}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={isOpen && visible[active] ? `${id}-${active}` : undefined}
          placeholder={isOpen && selected ? selected.name : "Piš a vyber"}
          value={query ?? selected?.name ?? ""}
          onFocus={() => !isOpen && open()}
          onClick={() => !isOpen && open()}
          onBlur={({ currentTarget }) => {
            // Když zaměření ztratí celé okno, políčko ho drží dál a seznam má počkat.
            if (document.activeElement !== currentTarget) close();
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        {isOpen && (
          <div className="picker-list">
            <div
              role="listbox"
              id={`${id}-list`}
              aria-label={label}
              tabIndex={-1}
              // Stisk myši nesmí sebrat políčku zaměření, seznam by se zavřel před výběrem.
              onMouseDown={(event) => event.preventDefault()}
            >
              {visible.map((option, index) => (
                <div
                  key={option.id}
                  id={`${id}-${index}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={index === active}
                  onMouseMove={() => index !== active && setActive(index)}
                  onClick={() => pick(option)}
                  onKeyDown={onKeyDown}
                >
                  {option.name}
                  {option.group && <small>{option.group}</small>}
                </div>
              ))}
            </div>
            {found.length === 0 && <p className="soft">{empty}</p>}
            {found.length > VISIBLE && (
              <p className="soft">Dalších {found.length - VISIBLE} najdeš, když budeš psát dál.</p>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/** Hledání v tabulce, která už je na stránce. */
export function SearchField({
  label = "Hledat",
  value,
  onChange,
}: {
  label?: string;
  value: string;
  onChange(value: string): void;
}) {
  return (
    <label>
      {label}
      <input type="search" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

/** Zúžení tabulky na jednu hodnotu. Prázdný text znamená všechno. */
export function FilterSelect({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: [string, string][];
  value: string;
  onChange(value: string): void;
}) {
  if (options.length < 2) return null;
  return (
    <label>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Všechno</option>
        {options.map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
