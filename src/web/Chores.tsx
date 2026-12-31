import type { Chore } from "../contracts/advice.js";

/** Drobnosti, které jde udělat hned a trénink nepřeruší. */
export function Chores({ chores }: { chores: Chore[] }) {
  if (chores.length === 0) return null;
  return (
    <section>
      <h2>Co můžeš udělat hned</h2>
      <ChoreList chores={chores} />
    </section>
  );
}

/** Návrhy k jednomu skillu na pozadí, i ty, na které ještě něco chybí. */
export function Tips({ tips }: { tips: Chore[] }) {
  const ready = tips.filter(({ isReady }) => isReady);
  const later = tips.filter(({ isReady }) => !isReady);
  return (
    <section>
      <h2>Návrhy</h2>
      {ready.length > 0 ? (
        <ChoreList chores={ready} />
      ) : (
        <p>Teď není potřeba nic dělat, všechno běží.</p>
      )}
      {later.length > 0 && (
        <>
          <h3>Až to půjde</h3>
          <ChoreList chores={later} />
        </>
      )}
      {tips.length > 1 && (
        <p className="soft">Každý návrh počítá s celou bankou a všemi penězi zvlášť.</p>
      )}
    </section>
  );
}

function ChoreList({ chores }: { chores: Chore[] }) {
  return (
    <ul className="plain">
      {chores.map(({ text, detail }) => (
        <li key={text}>
          <strong>{text}.</strong> <span className="soft">{detail}</span>
        </li>
      ))}
    </ul>
  );
}
