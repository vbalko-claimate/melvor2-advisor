/** Splněný, nebo zbývající krok. */
export function Mark({ done }: { done: boolean }) {
  return (
    <svg viewBox="0 0 30 30" role="img" aria-label={done ? "Hotovo" : "Zbývá"}>
      {done ? (
        <>
          <circle cx="15" cy="15" r="14" fill="var(--good)" />
          <path d="M8 15l5 5 9-10" fill="none" stroke="var(--bg)" strokeWidth="3" />
        </>
      ) : (
        <circle cx="15" cy="15" r="13" fill="none" stroke="var(--soft)" strokeWidth="2" />
      )}
    </svg>
  );
}
