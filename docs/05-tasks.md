# Tasky

Vychází z [plánu](02-plan.md), [design plánu](03-design-plan.md) a [kontraktů](04-contracts.md).

**Velikost:** S = jeden malý modul, M = několik souborů, L = samostatná větší část.
**Společná podmínka hotovo:** projde `typecheck` a testy, v repozitáři není žádný save ani herní data.

## M0 Základ

- [x] **T-01 Nástroje projektu** · S · závisí na: –
  - `typescript` už je; doplnit testovací nástroj, lint a CI.
  - Hotovo: `typecheck` a testy běží jedním příkazem lokálně i v CI.
- [ ] **T-02 Licenční podmínky hry** · S · závisí na: –
  - Přečíst EULA hry a zapsat, co platí pro čtení dat a dekompilaci.
  - Hotovo: rozhodnutí je v plánu; určuje postup v T-23.

## M1 Stav

- [x] **T-03 Zapisovač syntetických savů** · M · T-01 · C-01
  - Testovací nástroj, který z popisu sestaví save včetně poškozených variant.
  - Hotovo: vytvoří platný, uříznutý a neznámý save bez reálných dat.
- [x] **T-04 Nalezení hry a savů** · S · T-01 · UC-01
  - macOS cesty, více Steam účtů, více postav, ruční cesta.
  - Hotovo: testy na dočasné složce; `jwt.dat` se neotevírá.
- [x] **T-05 Čtečka struktury savu** · M · T-03 · C-01
  - Brotli, hlavička, entity, komponenty, kontrola délek.
  - Hotovo: poškozený vstup skončí chybou, ne pádem nebo zacyklením; začátek entit se nehledá podle názvu.
- [ ] **T-06 Dekodér XP, měn a banky** · M · T-05 · C-02
  - Hotovo: hodnoty ručně porovnané s hrou u tří skillů, všech měn a deseti předmětů.
  - Stav: banka souhlasí s hrou včetně všech záložek. Zbývá výslovně potvrdit měny a tři skilly.
- [x] **T-07 Dekodér vybavení, loadoutů a toolbeltů** · M · T-05 · C-02
  - Hotovo: vysvětlené příznaky slotů; prázdný slot i bumerang se čtou správně.
- [ ] **T-08 Dekodér běžící akce** · M · T-05 · C-02
  - Hotovo: správná entita i recept u pěti různých skillů.
  - Stav: funguje i s receptem u Woodcutting, Mining, Fishing a Thieving. Zbývá ověřit pátý skill a rozpoznání nepřítele nebo dungeonu.
- [x] **T-09 Převod XP na level** · S · T-06
  - Porovnat kandidátní tabulku s celkovým levelem v hlavičce savu.
  - Hotovo: součet levelů sedí ve všech dostupných savech. Levely nad 73 ověřit, až budou.
- [x] **T-10 Čtečka herních dat** · L · T-01 · C-03
  - Adresář PCK, vytažení JSON, normalizace, cache.
  - Hotovo: všechny ID z banky a vybavení jdou dohledat; změna `.pck` zneplatní cache.
- [x] **T-11 Server a sledování savu** · M · T-04, T-06, T-07, T-08 · UC-02, C-05
  - `characters`, `state`, `events`; opakování čtení a poslední platný stav.
  - Hotovo: změna se projeví do 5 s; server odmítne cizí `Host` a `Origin`.
- [x] **T-12 Obrazovka stavu** · M · T-10, T-11 · UC-01, UC-02
  - Kostra UI, přehled postavy a stavy z design plánu.
  - Hotovo: použitelné na 480 px, klávesnicí a v obou režimech.

## M2 Skilly

- [x] **T-13 Vyhodnocení požadavků** · M · T-09, T-10 · UC-03, C-04
  - Hotovo: `met`, `unmet` a `unknown` mají testy; nepodporovaný typ dá `unknown`.
- [x] **T-14 Sběr a skládání bonusů** · L · T-07, T-10 · UC-06, C-04
  - Začít vybavením, sety, toolbeltem a mastery guild; ostatní zdroje uvádět v `notApplied`.
  - Hotovo: každý bonus má zdroj; nic nezmizí beze stopy.
- [x] **T-15 Měření skutečné rychlosti** · M · T-08, T-11 · UC-05
  - Hotovo: změna akce, pauza a offline postup měření nezkreslí.
- [x] **T-16 Model Woodcutting, Mining, Fishing** · M · T-13, T-14, T-15 · UC-03
  - Hotovo: u každého skillu aspoň jedna akce `verified`.
- [x] **T-17 Model artisan skillů a Cooking** · L · T-16 · UC-03
  - Včetně zásob a chybějících surovin.
  - Hotovo: aspoň dva artisan skilly mají akci `verified`.
- [x] **T-18 API a obrazovka skillů** · M · T-12, T-16 · UC-03, UC-05, UC-06
  - Hotovo: z každého čísla jde otevřít rozpis; naměřená hodnota je vedle spočtené.
- [x] **T-19 Co dělat teď** · M · T-17, T-18 · UC-04
  - Hotovo: nejvýše tři návrhy se stálým pořadím; vyřazení skillu funguje.
- [x] **T-20 Model ostatních skillů** · L · T-17 · UC-03
  - Firemaking, Thieving, Agility, Astrology, Hunting; Farming a Ranching zvlášť.
  - Hotovo: každý skill má model, nebo je výslovně `unsupported`.

## M3 Boj

- [x] **T-21 Zbývající zdroje bonusů** · L · T-14 · UC-07
  - Peti, obchod, astrologie, agility, modlitby, lektvary.
  - Hotovo: `notApplied` obsahuje jen podmíněné a zdokumentované výjimky.
- [ ] **T-22 Kontrolní sada soubojů** · S · T-07 · UC-07
  - Zapsat z hry max hit a šanci na zásah pro různé styly a nepřátele.
  - Hotovo: aspoň 12 měření, čtyři na každý styl.
- [ ] **T-23 Bojové vzorce** · L · T-02, T-21, T-22 · UC-07
  - Odvodit z kontrolní sady, případně postupem povoleným v T-02.
  - Hotovo: vzorce souhlasí s celou sadou; jinak se M3 zastaví a přehodnotí.
- [ ] **T-24 Nejlepší sestava** · L · T-13, T-23 · UC-07
  - Hotovo: na malých datech dává stejný výsledek jako úplné prohledání; dodrží limit 2 s.
- [ ] **T-25 Další vylepšení a výběr nepřítele** · M · T-24 · UC-08, UC-09
  - Hotovo: každý návrh má způsob získání; nebezpečný nepřítel není doporučen.
- [ ] **T-26 API a obrazovka vybavení** · M · T-12, T-25 · UC-07, UC-08, UC-09
  - Hotovo: porovnání po slotech a jasný stav bez bezpečné sestavy.

## M4 Cíle

- [ ] **T-27 Plánovač cílů** · L · T-19, T-25 · UC-10
  - Graf závislostí z požadavků, receptů, obchodu a dropů.
  - Hotovo: kroky jsou v platném pořadí; cyklus skončí vysvětlením.
- [ ] **T-28 API a obrazovka cílů** · M · T-12, T-27 · UC-10
  - Hotovo: splněný krok se po změně savu sám odškrtne.

## Kudy začít
Doporučení pro nebojové skilly i přehled „co dělat teď“ jsou hotové. Bez modelu zůstávají Herblore, Hunting, Farming a Ranching a appka u nich říká proč. Zdroje bonusů jsou přečtené, výjimky vyjmenovává plán. Další je boj: T-02 (licence) a T-22 (kontrolní sada soubojů z hry), teprve potom T-23.
