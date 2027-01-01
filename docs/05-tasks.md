# Tasky

Vychází z [plánu](02-plan.md), [design plánu](03-design-plan.md) a [kontraktů](04-contracts.md).

**Velikost:** S = jeden malý modul, M = několik souborů, L = samostatná větší část.
**Společná podmínka hotovo:** projde `typecheck` a testy, v repozitáři není žádný save ani herní data.

## M0 Základ

- [x] **T-01 Nástroje projektu** · S · závisí na: –
  - `typescript` už je; doplnit testovací nástroj, lint a CI.
  - Hotovo: `typecheck` a testy běží jedním příkazem lokálně i v CI.
- [x] **T-02 Licenční podmínky hry** · S · závisí na: –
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
- [x] **T-06 Dekodér XP, měn a banky** · M · T-05 · C-02
  - Hotovo: hodnoty ručně porovnané s hrou u tří skillů, všech měn a deseti předmětů.
  - Stav: s hrou souhlasí banka včetně všech záložek, všechny tři měny a XP i level u Woodcutting, Magic a Thieving.
- [x] **T-07 Dekodér vybavení, loadoutů a toolbeltů** · M · T-05 · C-02
  - Hotovo: vysvětlené příznaky slotů; prázdný slot i bumerang se čtou správně.
- [x] **T-08 Dekodér běžící akce** · M · T-05 · C-02
  - Hotovo: správná entita i recept u pěti různých skillů.
  - Stav: funguje i s receptem u Woodcutting, Mining, Fishing, Thieving a Firemakingu. Nepřítele i dungeon potvrdily dva savy uložené během boje, recept u boje není.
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
- [x] **T-22 Kontrolní sada soubojů** · S · T-07 · UC-07
  - Šanci na zásah vzít z historie savů: hra vede zásahy a minutí pro každého nepřítele zvlášť. Ze hry opsat max hit a doplnit styly, které v historii chybí.
  - Osm měření šance na zásah sedí na vzorec v mezích náhody, viz [kontrolní sada](07-combat-control.md). Snímky ze hry pro Ranged, Melee i Magic sedí včetně poškození a odolnosti.
  - Hotovo: aspoň 12 měření, čtyři na každý styl.
- [x] **T-23 Bojové vzorce** · L · T-02, T-21, T-22 · UC-07
  - Ověřit na kontrolní sadě. Zdroj pravidel určuje T-02 v plánu.
  - Vzorce jsou v `src/engine/combat.ts`, staty postavy a nepřítele ve `fighters.ts` a simulace souboje ve `fight.ts`. Bonusy s podmínkou se jen ohlásí, bojové efekty doplnil T-32.
  - Hotovo: vzorce souhlasí s celou sadou; jinak se M3 zastaví a přehodnotí.
- [x] **T-24 Nejlepší sestava** · L · T-13, T-23 · UC-07
  - Hledání je v `src/engine/gear.ts`. Na skutečném savu trvá u všech 192 nepřátel nejvýš 1,2 s; u 43 z nich je aspoň jeden styl neúplný (`exhaustive: false`).
  - Hotovo: na malých datech dává stejný výsledek jako úplné prohledání; dodrží limit 2 s.
- [x] **T-25 Další vylepšení a výběr nepřítele** · M · T-24 · UC-08, UC-09
  - Výběr nepřítele je v `src/engine/enemies.ts`, návrhy kusů v `upgrades.ts` a cesta k předmětu v `acquisition.ts`. Na skutečném savu trvá výběr 3 až 6 s a návrhy 1,5 až 6 s, na zatíženém počítači i víc. T-26 proto musí výsledek počítat na pozadí a pamatovat si ho.
  - Hotovo: každý návrh má způsob získání; nebezpečný nepřítel není doporučen.
- [x] **T-26 API a obrazovka vybavení** · M · T-12, T-25 · UC-07, UC-08, UC-09
  - Výpočty běží ve dvou vláknech (`src/server/combat-*.ts`): sestavy s výběrem nepřítele a zvlášť nákupy. Obrazovka je v `src/web/Equipment.tsx`.
  - Hotovo: porovnání po slotech a jasný stav bez bezpečné sestavy.

## M4 Cíle

- [x] **T-27 Plánovač cílů** · L · T-19, T-25 · UC-10
  - Graf závislostí z požadavků, receptů, obchodu a dropů.
  - Hotovo: kroky jsou v platném pořadí; cyklus skončí vysvětlením.
  - Plánovač je v `src/engine/goals.ts`, graf závislostí v `goal-graph.ts` a odhad tréninku v `training.ts`.
  - Data nově obsahují questy, dungeony, truhly a zdroje z Farmingu, Ranchingu a Huntingu. Ze savu se čte postup questů.
  - Plán může trvat i několik sekund, T-28 ho proto musí počítat mimo hlavní vlákno jako rady k boji.
- [x] **T-28 API a obrazovka cílů** · M · T-12, T-27 · UC-10
  - Hotovo: splněný krok se po změně savu sám odškrtne.
  - Ověřeno za běhu hry: cíl na Coal se označil jako splněný hned po uložení.
  - Cíl je jeden na postavu a zvýhodňuje i návrhy na obrazovce Teď.

## M5 Zpřesnění

- [x] **T-29 Hunting** · M · T-16 · UC-03
  - Výpočet je v `src/engine/hunting.ts`. Hotovo: čas sedí na historii do 10 % aspoň ve třech úsecích.
- [x] **T-30 Farming a Ranching** · M · T-16, T-18 · UC-03
  - Výpočet je v `src/engine/passive.ts`, obrazovka v `src/web/Passive.tsx`.
  - Hotovo: XP sedí na historii a skilly se nemíchají do srovnání aktivních akcí.
- [x] **T-31 Učení z měření** · M · T-15 · UC-05, UC-06
  - Je v `src/measurement/learning.ts` a `lesson-store.ts`. Hotovo: oprava vznikne jen z průkazné odchylky a původní číslo zůstane vidět.
- [x] **T-32 Bojové efekty** · L · T-23, T-24 · UC-07, UC-09
  - Příprava efektů je v `src/engine/effects.ts`, simulace v `simulate.ts`.
  - Hotovo: neznámý efekt zůstal u 4 ze 192 nepřátel a souboje se slimy sedí na historii.
- [x] **T-33 Boj na obrazovce Teď** · M · T-19, T-25, T-32 · UC-04, UC-09
  - Výběr je v `src/engine/fight-options.ts`, karta v `src/web/FightCard.tsx`.
  - Hotovo: návrhy obsahují nejvýš jeden souboj, vždy vhodný bez dozoru, se sestavou a dobou, na kterou vystačí zásoby.
- [x] **T-34 Příprava na souboj a graf plánu** · L · T-28, T-32 · UC-10
  - Hledání je v `src/engine/preparation.ts`, graf v `src/web/PlanMap.tsx` a `plan-graph.ts`.
  - Hotovo: plán questu řekne, co si pořídit na nepřítele, na kterého hráč nemá, a kroky ukáže jako graf.
- [x] **T-35 Bez dozoru** · M · T-19, T-33 · UC-11
  - Výpočet je v `src/engine/unattended.ts`, obrazovka v `src/web/Away.tsx`.
  - Hotovo: pro zadaný počet hodin appka navrhne jen to, na co vystačí zásoby, a ukáže dosažený level.
- [x] **T-36 Priorita toho, co chybí jinde** · M · T-33, T-35 · UC-04, UC-11
  - Hledání je v `src/engine/gaps.ts`, přehled v `src/web/Gaps.tsx`.
  - Hotovo: level pro uzel v Astrology, quest nebo vlastněné vybavení a chybějící suroviny zvednou skill, který je doplní.
- [x] **T-37 Co jde udělat hned** · S · T-30, T-36 · UC-04, UC-11
  - Hledání je v `src/engine/chores.ts`, seznam v `src/web/Chores.tsx`.
  - Hotovo: appka upozorní na volné body v Astrology, zralou úrodu a prázdné záhony a řekne, co s nimi.
- [x] **T-38 Kontrola dlouhých běhů** · M · T-29, T-35 · UC-11
  - Záznam je v `src/measurement/run-log.ts`, srovnání v `run-check.ts`, tabulka v `src/web/Runs.tsx`.
  - Hotovo: appka po noci ukáže, jak dlouho akce běžela, co přinesla a jestli to odpovídá odhadu.
- [x] **T-39 Upozornění na konec akce** · S · T-38 · UC-11
  - Rozhodování je v `src/measurement/run-alert.ts`, pruh a systémové upozornění v `src/web/Alert.tsx`.
  - Hotovo: appka se ozve, když akce skončí nebo jí brzy dojdou zásoby, a řekne, co pustit dál.
- [x] **T-40 Napojení místního doplňku** · M · T-39 · UC-04, UC-11
  - Rozhraní je v `src/contracts/automation.ts`, připojení v `src/server/automation.ts`, obrazovka v `src/web/Automation.tsx`.
  - Hotovo: s doplňkem jde návrh rovnou pustit a hlídání zná cíl i vyřazené skilly. Bez doplňku se v appce nic nezmění.
- [x] **T-41 Přesnější čtení savu** · S · T-40 · UC-01
  - Postoje, oheň, lov vzácného druhu a jednorázové úkoly guildy se čtou podle přesného formátu, viz C-01.
  - Hotovo: na 14 savech se každá z těchto částí přečte beze zbytku a proti dřívějšku přibyly jen splněné jednorázové úkoly. Hodnosti, které díky nim vyšly, sedí se hrou.
- [x] **T-42 Bonusy s podmínkou a odolnost** · M · T-32 · UC-07, UC-08, UC-09
  - Vyhodnocení je v `src/engine/conditions.ts`, čtení v `src/game-data/normalize.ts`, vzorec odolnosti v `src/engine/combat.ts`.
  - Hotovo: bonus na úkol, oblast, modlitbu, postoj, styl, kouzlo nebo obsazený slot platí jen v souboji, kterého se týká, a rozhoduje i o výběru vybavení. V herních datech nezbyl předmět s podmínkou, kterou appka nezná.
- [x] **T-43 Přesnější rychlé hledání sestav** · S · T-24, T-33 · UC-04, UC-07, UC-09
  - Přibližný výběr v `src/engine/gear.ts` střídá pořadí podle útoku a podle vyvážené sestavy. Nasazené vybavení se zkouší vždycky.
  - Hotovo: na 21 nepřátelích s bezpečnou sestavou je rychlé hledání v průměru o 0,6 % pomalejší než důkladné, dřív to bylo o 3,2 %. Kvůli zrychlení do 3 % appka převlékání nenavrhne.
- [x] **T-44 Automatika podle plánu** · M · T-28, T-40 · UC-04, UC-10
  - Krok plánu nese činnost v `GoalStep.making`, návrh z ní dělá `src/engine/next-steps.ts` a ovládání je v `src/web/PlanRun.tsx`, stav kroků v `src/web/plan-state.ts`.
  - Hotovo: výroba a sběr do plánu jsou mezi návrhy, takže je doplněk pustí sám, a plán jde spustit přímo v Cílech. Graf ukazuje, co běží, co půjde samo a co čeká na hráče. Souboje, nákupy, vylepšení a převlékání zůstávají na hráči.

- [x] **T-45 Indikátor práce, hledání a filtry** · M · T-26, T-28 · UC-05, UC-10
  - `src/web/Busy.tsx` a `pending.ts` ukazují, že se počítá: pruh nahoře u každého dotazu, kolečko s vteřinami na místě výsledku a stav tlačítek, která hru nebo automatiku ovládají. `src/web/Picker.tsx` a `search.ts` jsou výběr psaním a filtry.
  - Hotovo: cíl, nepřítel, předmět i akce se vybírají psaním bez ohledu na diakritiku, nepřátelé jdou zúžit na oblast a předměty na druh. Tabulky nepřátel, vylepšení a akcí mají hledání, první dvě i filtry. Plán ke stejnému savu vyjde pokaždé stejně.
- [x] **T-46 Souboje v automatice** · M · T-33, T-44 · UC-04, UC-10
  - Co udělat před soubojem, skládá `src/engine/fight-setup.ts`. Do kroků plánu ho doplňuje `src/engine/goals.ts`, stav kroku počítá `src/web/plan-state.ts`.
  - Hotovo: krok, který splní bezpečný souboj, půjde sám, když má postava všechno na sobě. Jinak graf řekne, co udělat nejdřív. Výdrž počítá s nasazeným jídlem, takže včas přijde i upozornění na jeho konec. Převlékání zůstává na hráči.
- [x] **T-47 Cíl dodělat slayer úkol** · M · T-34, T-46 · UC-10
  - Zbytek úkolu plánuje `src/engine/goal-graph.ts`, spotřebu run a střeliva počítá `src/engine/gear.ts`.
  - Hotovo: plán najde přípravu, se kterou jde úkol dobít s jídlem na všechna zbývající zabití, a zahrne i chybějící runy a střelivo. Mezi stejně dobrými kusy vybavení dává přednost těm, které šetří runy, a těm nasazeným.
  - Nové uložení hry nezahodí rozdělaný výpočet plánu ani návrhů. Počká, až doběhne (`src/web/use-turn.ts`).
- [x] **T-48 Souboje bezpečné jen s jídlem** · S · T-46, T-47 · UC-04, UC-10
  - Pravidlo je v `Scout.risks` (`src/engine/enemies.ts`), souboj vybírá `safeFight` (`src/engine/fight-options.ts`).
  - Hotovo: automatika smí pustit i nepřítele z plánu, kterého postava přežije jen s jídlem. Karta souboje i graf to říkají.
- [x] **T-49 Výroba zásob na souboje** · M · T-47, T-48 · UC-10
  - Spotřebu a doplňování počítá `src/engine/fight-supplies.ts`, do plánu je přidává `src/engine/goal-graph.ts`.
  - Hotovo: před soubojem je v plánu krok na jídlo, runy a střelivo, které na něj chybí. Slayer úkol jde naplánovat i bez jídla v bance.
- [x] **T-50 Průběh dlouhého výpočtu** · S · T-45 · UC-10
  - Výpočet hlásí průběh přes `src/engine/progress.ts`, posledních pět řádků drží `src/server/combat-service.ts`.
  - Hotovo: při hledání plánu stránka píše, co se zrovna zkouší, třeba styl, vybavení nebo zásoby. Hlášení nemění výsledek.
- [x] **T-51 Přesnější spotřeba jídla** · S · T-32, T-48 · UC-07, UC-09
  - V simulaci (`src/engine/simulate.ts`) přestaly na postavu působit nové efekty, jakmile utržila víc než svoje zdraví. Dlouhé souboje s jídlem proto vycházely levněji, než jsou.
  - Hotovo: spotřeba jídla u Royal Bee i poškození za noc s Bee sedí na historii do 10 %.
- [x] **T-52 Úpravy plánu** · M · T-28, T-34, T-49 · UC-10
  - Pravidla jsou v `src/engine/plan-choices.ts`, ovládání v `src/web/PlanChoices.tsx`.
  - Hotovo: u kroku jde vypnout činnost a plán najde jinou, před krok jde přidat vlastní příprava a obojí jde vzít zpátky.
- [x] **T-53 Změna cíle za běhu** · S · T-52 · UC-10
  - Plány drží `src/web/plan-store.ts` mimo záložku Cíle.
  - Hotovo: přepnutí záložky plán nezahodí ani nezruší jeho výpočet a běžící hlídání jde přepnout na jiný plán přímo z Cílů.
- [x] **T-54 Počet kusů pro doplněk** · S · T-53 · UC-10
  - Hotovo: tlačítko Pustit ve hře u kroku plánu předá doplňku, kolik kusů ještě chybí.
- [x] **T-55 Průběh kroků plánu** · M · T-28, T-53 · UC-10
  - Čísla ze hry čte `src/engine/step-progress.ts`, procenta a čas počítá `src/web/step-progress.ts`.
  - Hotovo: graf, seznam i běžící plán ukazují, kolik procent kroku je hotovo a kolik času zbývá.
- [x] **T-56 Obnovení stránky bez nového výpočtu** · M · T-53, T-55 · UC-10
  - Server drží plány v `src/server/plan-cache.ts`, prohlížeč poslední výsledky v `src/web/remember.ts`.
  - Hotovo: po obnovení stránky je hned vidět poslední plán i návrhy a hledání cesty se nespouští znovu.
- [x] **T-57 Pustit vybraný krok** · M · T-52, T-54 · UC-10
  - Co krok pustí, určuje `src/web/step-launch.ts`, tlačítko je v `src/web/StepLaunch.tsx`.
  - Hotovo: krok vybraný v grafu jde pustit hned. Když plán běží, přejde na něj a potom pokračuje dál.
- [x] **T-58 Samostatná aplikace pro Mac** · M · T-17
  - Okno a hlídání serveru jsou v `mac/main.swift`, sestavuje je `mac/build.sh`.
  - Hotovo: rádce běží bez terminálu a prohlížeče, po pádu serveru ho aplikace sama znovu pustí.
- [x] **T-59 Srozumitelný popis kroku** · S · T-55, T-57 · UC-10
  - Důvod kroku skládá `reasonFor` v `src/web/plan-state.ts` ze závislostí v plánu.
  - Hotovo: krok říká, co udělat, k čemu to je, kolik chybí a proč ho automatika nepustí.
- [x] **T-60 Splněné kroky plánu** · M · T-55, T-56 · UC-10
  - Pamatuje si je `src/measurement/plan-history.ts`, ukazuje `src/web/DoneSteps.tsx`.
  - Hotovo: plán ukáže i kroky, které z něj po splnění zmizely, a čas, kdy se splnily.
- [x] **T-61 Suroviny na trénink** · M · T-49, T-60 · UC-10
  - Spotřebu sčítá `Trainer` v `src/engine/training.ts`, kroky z ní dělá `src/engine/goal-graph.ts`.
  - Hotovo: co na trénink chybí, má plán jako vlastní kroky před ním a automatika trénuje právě tím.
- [x] **T-62 Rychlejší plán** · M · T-56, T-61 · UC-10
  - Sestavy si pamatuje `src/engine/gear-memo.ts`, průzkum dělí `src/server/scout-crew.ts`.
  - Hotovo: plán po změně, která se boje netýká, vyjde do pár vteřin a výsledek je stejný jako dřív.
- [x] **T-63 Celá výbava u souboje** · M · T-59, T-62 · UC-07, UC-10
  - Výbavu skládá `src/engine/loadout.ts`, se současným stavem ji porovnává `src/web/outfit-rows.ts`.
  - Hotovo: každý souboj ukazuje celou výbavu i s modlitbami, opaskem, postojem, kouzlem a jídlem a zvýrazní, co se liší.
- [x] **T-64 Návrhy pro Farming a Ranching** · M · T-30, T-38 · UC-03
  - Návrhy skládá `src/engine/background-tips.ts`, ukazuje je `src/web/Chores.tsx`.
  - Hotovo: rádce řekne, co osít a kde vzít semínka, který záhon nebo pozemek koupit a jakou ohradu postavit, vylepšit nebo doplnit.

- [x] **T-65 Kouzelnické vybavení u ostatních stylů** · S · T-42 · UC-02
  - Rychlé hledání sestav zahazovalo lepší kusy. Vítěze teď `src/engine/gear.ts` zkusí zlepšit výměnou po jednom slotu.
  - Hotovo: plán na Ranged nevybere klobouk, který kazí přesnost, když je v bance lepší kus.

- [x] **T-66 Modlitby a opasek ve výpočtu souboje** · M · T-65
  - Cena a spotřeba modliteb i věcí v opasku, požadavky a odemčené sloty se čtou z herních dat, množství v opasku ze savu.
  - K hotové sestavě se vybere modlitba a věc do opasku. Zapnutá volba zůstane, dokud jiná není aspoň o 3 % lepší; modlitba, která proti nepříteli nic nedělá, se vypne. Co by došlo do hodiny, se nepočítá.
  - Přípravu před soubojem to přidá, jen když bez ní souboj není bezpečný. Modlitba, která jen zrychluje, začátku nebrání.
  - Nepočítá se: lektvary, které hráč teprve může vyrobit, slevy na cenu modliteb a to, že kus z opasku někdy neubude.
  - Hrubý odhad nově zná i bonus k utrženému poškození.

- [x] **T-67 Postoj a vyrobitelné vybavení na trénink boje** · M · T-61, T-65 · UC-10
  - Trénink skillu hledá sestavu přímo pro postoj, který ho zvyšuje. Dřív mohl vhodný postoj zmizet, když ho u nejslibnějších soubojů neuměla zbraň.
  - Kusy, které jde vyrobit nebo koupit hned, zkouší `src/engine/outfitting.ts`. Do plánu se dostanou, jen když i s výrobou ušetří aspoň 5 minut a 5 % času. Krok pak říká, jak dlouho trvá výroba, trénink s nimi a trénink bez nich.
  - Nepočítá se střelivo, runy a kusy, na jejichž výrobu nebo nošení chybí level.

## Kudy začít
Doporučení pro nebojové skilly i přehled „co dělat teď“ jsou hotové. Hunting má vlastní výpočet, Farming a Ranching přehled na pozadí a odchylky od měření se appka učí opravovat (T-29 až T-31). Souboje počítají i s bojovými efekty (T-32) a nejlepší z nich je i mezi návrhy na obrazovce Teď (T-33). Bez modelu zůstávají loupeže v Thievingu. Zdroje bonusů jsou přečtené, výjimky vyjmenovává plán. Pravidla z dekompilace se podle T-02 používají a ověřují na historii. Appka umí spočítat celý souboj s nepřítelem v současném vybavení (T-23) a najít nejlepší vlastněnou sestavu (T-24), vybrat nepřítele podle cíle a navrhnout další kus (T-25) a ukázat to na obrazovce Vybavení (T-26). K levelu, předmětu, dungeonu i questu umí sestavit kroky (T-27) a ukázat je na obrazovce Cíle (T-28). Všechny naplánované tasky jsou hotové.
