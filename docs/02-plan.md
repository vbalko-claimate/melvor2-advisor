# Plán

## Cíl
Hráč otevře lokální stránku a do minuty ví, co má dělat dál a proč. Vychází z [use cases](01-use-cases.md).

## Co už je ověřené
Ověřeno 28. 12. 2026 na jedné postavě, macOS a Steam verzi hry.

- Save je Brotli stream s čitelnou strukturou entit a komponent.
- Ze savu jde přečíst XP, měny, banka, vybavení, loadouty a toolbelty.
- Převod XP na level odpovídá celkovému levelu ve všech 14 zkoumaných souborech.
- Herní data jsou v `Melvor2.pck` jako nešifrovaný JSON.

## Co ověřené není
- Výpočet času akcí a pořadí skládání bonusů.
- Bojové vzorce (šance na zásah, max hit).
- Jiné verze savu, Windows a Linux.
- Licenční podmínky hry vůči dekompilaci. Do jejich přečtení se DLL nedekompiluje.

## Milníky

| Milník | Výsledek pro hráče | Use cases | Hotovo, když |
|---|---|---|---|
| M0 Základ | Zatím nic | – | Projekt jde sestavit a testovat, kontrakty se zkompilují |
| M1 Stav | Živý přehled postavy | UC-01, UC-02 | Údaje souhlasí s hrou a obnovují se |
| M2 Skilly | Co trénovat a proč | UC-03 až UC-06 | Výpočet sedí s měřením do 10 % u ověřených akcí |
| M3 Boj | Vybavení a nepřátelé | UC-07 až UC-09 | Výpočet souhlasí s kontrolní sadou soubojů |
| M4 Cíle | Kroky k cíli | UC-10 | Plán vede od aktuálního stavu ke splnitelnému cíli |

Každý milník je sám o sobě použitelný. Po M2 se rozhodne, zda pokračovat bojem, nebo doplnit další skilly.

## Pořadí skillů v M2
1. **Woodcutting, Mining, Fishing:** bez surovin, nejjednodušší měření.
2. **Artisan skilly** (Smithing, Fletching, Crafting, Runecrafting, Herblore, Beastcrafting) a Cooking: společný model receptů.
3. **Firemaking, Thieving, Agility, Astrology, Hunting:** vlastní pravidla.
4. **Farming, Ranching:** pasivní čas, nejsou přímo srovnatelné přes XP/h.

Skill bez hotového modelu appka uvede jako nepodporovaný a nebude ho hodnotit.

## Rizika

| Riziko | Dopad | Opatření |
|---|---|---|
| Update změní formát savu | Appka nečte stav | Kontrola verze, čtení po komponentách, testy na syntetických datech |
| Update změní herní data | Špatná doporučení | Data se načítají z instalace a cache se váže na otisk souboru |
| Chybějící bonus | Nepřesné pořadí | Pokrytí bonusů u výsledku, porovnání s měřením (UC-05) |
| Bojové vzorce nejdou odvodit | M3 se zdrží | Nejdřív ověřovací task, M3 až po něm |
| Mnoho kombinací vybavení | Pomalý výpočet | Vyřazení jednoznačně horších kusů, časový limit |
| Únik osobních dat do veřejného repa | Ztráta soukromí | Savy v `.gitignore`, testy jen na syntetických datech |

## Rozhodnutí

| # | Rozhodnutí | Důvod |
|---|---|---|
| D1 | Číst save, ne obrazovku ani paměť procesu | Přesné a bez zásahu do hry |
| D2 | TypeScript pro server i UI | Jedny kontrakty pro obě strany |
| D3 | Lokální web, ne desktopová appka | Nejkratší cesta k použitelné verzi |
| D4 | Deterministické výpočty bez LLM | Čísla musí být ověřitelná |
| D5 | Neznámé se přizná, neodhaduje potichu | Špatná rada je horší než žádná |
