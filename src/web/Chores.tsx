import type { Chore } from "../contracts/advice.js";

/** Drobnosti, které jde udělat hned a trénink nepřeruší. */
export function Chores({ chores }: { chores: Chore[] }) {
  if (chores.length === 0) return null;
  return (
    <section>
      <h2>Co můžeš udělat hned</h2>
      <ul className="plain">
        {chores.map(({ text, detail }) => (
          <li key={text}>
            <strong>{text}.</strong> <span className="soft">{detail}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
