/** Ohlásí hráči, co dlouhý výpočet zrovna dělá. Na výsledek nemá vliv. */
export type Report = (text: string) => void;

export const silent: Report = () => {};
