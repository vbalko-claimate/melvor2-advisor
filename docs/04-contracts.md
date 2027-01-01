# Kontrakty

Zdrojem pravdy pro typy je [`src/contracts`](../src/contracts/index.ts). Tento dokument popisuje, co z typů není vidět: formát souborů, chování API a pravidla změn.

| ID | Kontrakt | Typy | Kdo ho plní → kdo ho používá |
|---|---|---|---|
| C-01 | Formát savu | [save.ts](../src/contracts/save.ts) | hra → `save-reader` |
| C-02 | Stav postavy | [game-state.ts](../src/contracts/game-state.ts) | `save-reader` → všichni |
| C-03 | Herní data | [game-data.ts](../src/contracts/game-data.ts) | `game-data` → `engine` |
| C-04 | Doporučení | [advice.ts](../src/contracts/advice.ts) | `engine`, `measurement` → `server` |
| C-05 | HTTP API | [api.ts](../src/contracts/api.ts) | `server` → `web` |

## C-01 Formát savu

Zjištěno rozborem 14 souborů ve verzích 33 a 34. Nejde o oficiální dokumentaci.

**Umístění na macOS:** `~/Library/Application Support/Games By Malcs/Melvor Idle 2/steam/<steamId>/saves/save_<guid>.sav`

**Komprese:** Brotli bez vlastní hlavičky. Stream nemusí být korektně ukončený, dekodér proto musí přijmout i data bez koncové značky.

**Základní typy:** čísla jsou little-endian. `string` je UTF-8 s délkou v bajtech uloženou jako 7bitový varint.

```text
Save
  int32    verze
  byte[16] GUID postavy (první tři části GUID jsou little-endian)
  string   jméno postavy
  string   neznámý, ve všech vzorcích stejný text
  uint64   čas uložení (.NET DateTime.ToBinary, ticky v UTC)
  string   název aktivity, např. Mining
  string   ikona aktivity
  string   název akce, např. Gold Ore
  string   ikona akce
  int32    celkový level
  int64    GP
  int64    Slayer Coins
  byte     neznámý
  int32    počet entit
  Entity[]
  int32    počet běžících komponent (ve vzorcích 1)
  string   běžící entita
  string   běžící komponenta
  byte[]   zbytek, zřejmě kontrolní součet

Entity
  string   název, např. MelvorBase:Bank
  int32    délka všeho, co v entitě následuje
  int32    počet komponent
  Component[]
  byte[]   zbytek do délky entity

Component
  string   název, např. Inventory
  int32    délka dat (může být 0)
  byte[]   data
```

### Známé komponenty

| Entita / komponenta | Rozložení | Jistota |
|---|---|---|
| `<skill>/Experience` | `float64` XP | XP odpovídá celkovému levelu ve všech souborech |
| `Bank/Wallet` | `int32` počet, pak `int64` množství + `string` měna | platná ID ve všech souborech, hodnoty porovnat s hrou |
| `Bank/Inventory` | `int32` nula, `int32` počet záložek; záložka viz níže; zbytek neobsahuje množství | 13 souborů, 1 až 5 záložek, platná ID bez duplicit; hodnoty ve všech záložkách ručně porovnané s hrou |
| `Combat/Equipment` | `int32` počet, pak `string` slot + `int32` délka + data slotu; pak `int32` počet loadoutů a u každého `string` název + `int32` délka + stejný seznam slotů | platná ID ve všech souborech |
| `<skill>/Toolbelt` | seznam slotů a loadoutů ve stejném tvaru jako `Combat/Equipment`, jen s jinými daty slotu | platná ID ve všech souborech |
| `Combat/Player` | 3 bloky s délkou (zdraví, ward, časovač), tah viz níže, 12 bajtů, `int32` počet + `string` postoje, kterými byl hráč zasažen, `byte` rozbitá zbroj, `int32` počet + dvojice `string` typ zbraně a `string` postoj, `int32` počet + dvojice sestava a postoj | 14 souborů verze 33 a 34, z toho jeden uprostřed útoku; omráčení ověřené není |
| `<skill>/MasteryGuild` | `byte` má kategorii a `string`, `int32` počet úkolů a u každého `string` ID + `int32` délka + blok: `byte` má počítadlo, a pokud ano, `string` ID + `int32` délka + `float64` postup + `byte` splněno + `byte` běží; nakonec `byte` jednorázový úkol splněn | 14 souborů, 3 253 úkolů. Poslední bajt platí jen u úkolu bez počítadla i podmínky |
| `Firemaking/Bonfire` | `int32` celková doba, `int32` zbývá, `byte` pozastaveno, `byte` má oheň a `string`, `byte` zapnutý | 14 souborů, všude vyhaslý; hořící ověřený není |
| `Hunting/Action` | 14 bajtů, `int32` počet zvířat a u každého `string` ID + `int32` délka + blok: 12 bajtů, `byte` má past a `string`, `byte`, `byte` má vzácný druh a `string`, `int32` stav, `byte` návnada, 10 bajtů | 14 souborů, v žádném nebyl vzácný druh |
| `Combat/MagicSpells` | `byte` má kouzlo, a pokud ano, `string` kouzlo; zbytek je kniha a kouzla v sestavách | platná ID ve všech souborech |

Záložka banky: 14 bajtů stejných ve všech vzorcích, `int32` počet předmětů a u každého `int32` množství + 2 bajty nula + `string` předmět, `string` název, `int32` počet pravidel a u každého 2 bajty druh + `string` skill, `byte` má ikonu, a pokud ano, `string` předmět.

Data slotu ve vybavení: `int32` množství, `byte` obsazeno z jiného slotu, `byte` má předmět, a pokud ano, `string` předmět. Prázdný slot a slot obsazený odjinud mají množství `-1`; ve stavu se převádí na 0.

Tah v boji: `int32` druh a `byte` probíhá. Druh 0 (čeká) nemá nic dalšího, 1 (útok) má `string` útok + 29 bajtů, 2 (omráčení) `string` efekt + `int32` zbývající tahy.

Data slotu v toolbeltu: `int32` množství, `byte` má předmět, a pokud ano, `string` předmět.

**Převod XP na level:** klasická tabulka z původní hry. Součet levelů 25 skillů se rovná celkovému levelu z hlavičky ve všech 14 souborech (celkem 256 až 1115). Nejvyšší level ve vzorcích byl 73, vyšší levely a strop 99 ověřené nejsou.

### Nejasné části
- Podoba hlavičky a traileru, když neběží žádná akce. Takový save zatím nemáme.
- Posledních 37 bajtů: 32 z nich vypadá jako kontrolní součet.
- Data za záložkami banky. Podle ID jde nejspíš o zamčené předměty a zapamatované záložky.
- Bajt za komponentami skillu.

### Pravidla čtení
1. Soubor se otevírá jen pro čtení.
2. Každá délka se před použitím ověří proti konci nadřazeného bloku.
3. Komponenta, kterou appka nepotřebuje, se přeskočí. Chybějící nebo poškozená potřebná komponenta se zapíše do `diagnostics`.
4. Nepřečtený zbytek komponenty se ohlásí jako `COMPONENT_NOT_FULLY_READ`. Známý a záměrně vynechaný zbytek se přeskočí výslovně v dekodéru.
5. Neznámá verze není chyba, pokud struktura sedí. Přidá se `UNKNOWN_SAVE_VERSION`.

## C-02 Stav postavy
- `diagnostics` říká, co chybí. Prázdné pole `bank` bez diagnostiky znamená prázdnou banku.
- `savedAt` je čas zapsaný v savu, ne čas změny souboru.
- `activeAction.recipe` doplní `linkState` podle zobrazovaného názvu. U boje a neznámého názvu je `null`.
- `hunting` spojuje deník s vybranou pastí a návnadou. `farmPlots` obsahuje jen koupené záhony, `readyAt` se počítá z herních hodin (60 tiků za sekundu) od `savedAt`. `ranchLands` jsou koupené pozemky i s ohradou a zvířaty, prázdný má `enclosure` null.
- `corrections` ze savu nejdou, dekodér vrací prázdné pole. Doplní je server z měření.
- ID, které není v herních datech, ve stavu zůstane a přidá se `UNKNOWN_GAME_ID`.

## C-03 Herní data
**Zdroj:** `Data/Packages/MelvorBase.json` uvnitř `Melvor2.pck` (Godot PCK, formát 4). Adresář balíku i soubor jsou nešifrované. Poloha se vždy čte z adresáře balíku.

- Objekty jsou v `Objects.<Typ>[]` a mají lokální `Id`. Normalizace doplní jmenný prostor z pole `Namespace`.
- Skill receptu se bere z `EntityConfig.<skill>.Recipes`, ne z názvu.
- **ID receptu není jedinečné napříč skilly.** `Sapphire` je v Mining i Crafting, `WillowTree` ve Woodcutting i Farming. Recept proto vždy určuje dvojice skill + ID.
- Bojové skilly v `recipes` chybí. Farming a Ranching mají vlastní `farming` a `ranching`, protože se nehrají jako akce. U Astrology jsou recepty souhvězdí, u Agility trasy tratí, u Huntingu zvířata s podrobnostmi v `hunt`.
- `steps` je `null` u většiny Cooking a Herblore, protože zdroj uvádí 0. Herblore má místo kroků fáze v `brewing` a `intervalMs` je průměr na jednu lahvičku.
- `techniques` nese bonusy technik Agility. Platí na překážce, na jejíž obtížnost technika stačí.
- Šance v tabulce dropů je šance tabulky × podíl váhy položky.
- Šance nad 1 se omezí na 1 a ohlásí. Ve hře to teď platí jen pro `IronsteelPlatebody`.
- Vadný objekt se vynechá a zapíše do `diagnostics`, ostatní se načtou.
- Obsah se ověřuje proti MD5 uloženému v balíku.
- `sourceFingerprint` tvoří velikost a čas změny balíku. Data se drží jen v paměti, načtení trvá asi 70 ms.
- Požadavek s `IsOr: true` tvoří s předchozím skupinu `anyOf`, na začátku seznamu se pojí s dalším. Stačí splnit jednu možnost, stejně se čtou i náhradní požadavky souhvězdí (`SecondaryRequirements`).
- `origins` jsou truhly, Farming, Ranching a vzácné druhy zvířat, které mají vlastní podmínky. Ostatní vzácné druhy jsou mezi produkty zvířete. Říkají, odkud předmět je, ale ne jak dlouho to trvá.
- `quests` obsahují i zástupné questy, které hra zatím nenabízí. Skutečné jsou jen ty, které má v seznamu i save (`GameState.quests`).
- Quest má kroky a v nich úkoly. Obojí jde po sobě, cíle uvnitř úkolu jdou plnit v libovolném pořadí.
- `questStepActive` platí jen během daného kroku. Podmínka s nesplněným cílem uvnitř úkolu (`GoalIdIncomplete`) je `unsupported`.
- Podmínku souboje (úkol od Slayer mastera, oblast, modlitba, postoj, styl, kouzlo, obsazený slot) nese `condition`. Podmínka nebo škálování, které appka nezná, má `unsupportedCondition: true`, nečitelné bojové efekty se počítají v `unsupportedEffects`. Nic se nezahazuje potichu.
- Efekty jsou v `combat.effects`, klíčem je druh a ID, protože samotné ID se mezi druhy opakuje. `Bonuses.effects` a útoky na ně odkazují a přidávají šanci, cíl a spouštěč. Efekt, který appka zná jen jménem, má typ `unsupported`.
- `CombatArea.effect` nese bonusy a efekty oblasti. Neplatí, pokud je hráč vypnul nákupem (`DisableAreaEffect`).
- `perLevelOf` znamená, že se hodnota bonusu násobí úrovní uvedeného skillu.
- `Product.group` říká, které bonusy na kořist působí.
- `distractions` mají místo zástupného textu ze zdroje ID své lokace.
- Nic z herních dat se neukládá do repozitáře.

## C-04 Doporučení
- `confidence` celého výsledku odpovídá nejslabšímu použitému vzorci.
- Bonus s `unsupportedCondition: true` patří do `notApplied` s důvodem. Stejně tak bonus s `condition`, pokud nejde určit, jestli je splněná. Nesplněná podmínka se neohlašuje, bonus prostě neplatí.
- Podmínky se vyhodnocují zvlášť pro každý souboj, viz `src/engine/conditions.ts`. Úkol platí od kteréhokoli mastera.
- `unknown` požadavek se nikdy nevydává za `met`.
- `unreadSources` vyjmenuje zdroje bonusů, které appka ze savu nečte: dočasné události, obětování výrobků a oheň z Firemakingu, pokud ze savu neplyne, že nehoří. U Thievingu, Agility a Astrology přidá i nezapočítaná zranění, pády a události. Lektvary jsou v toolbeltu, takže započítané jsou.
- `DisplayRequirements` z herních dat jsou mezi požadavky. Akce dostupné jen během questu proto mimo něj vyjdou jako `unmet`.
- `recommended` je nejlepší akce s `availability` `met`, bez `consumedTool`, bez `risky` a se surovinami aspoň na 10 minut.
- `supplies.missing` říká, co chybí k jednomu dokončení. Úspory (`PreservationChance`) prodlouží `lastsForMs`.
- GP výroby je hodnota produktů bez prodejní hodnoty spotřebovaných surovin, takže může být záporné.
- `consumedTool` označí akci, která spotřebovává nasazený nástroj, např. Fallen Star. Hlavní radou být nemůže.
- Měření bere čas z počítadla hry, ne z hodin. Úseky delší než 60 s, se změnou akce nebo se změnou bonusů vynechá. Naměřená rychlost žije jen v paměti serveru, zkušenosti pro opravy se ukládají na disk.
- Odchylka nad 10 % při aspoň 200 dokončeních změní `confidence` na `estimate`. Číslo mění jen naučená oprava.
- `GET /api/advice/next` vrací `NextAdvice`. Souboje počítá jen s parametrem `fights=1`, bez něj je `fights: "skipped"` a odpověď je hned.
- `NextStep` je `SkillStep` nebo `FightStep`, rozliší je `kind`. `estimatedMs` je čas do `targetLevel` nebo `targetKills`. Když jsou `null`, je to doba, na kterou vystačí zásoby.
- Boj se z návrhů vyřadí jako celek přes `exclude=MelvorBase:Combat`.
- `GET /api/alert` vrací `RunAlert`, když nic neběží nebo běžící akci do 10 minut dojdou zásoby, jinak `null`.
- `GET /api/runs` vrací `RunCheck[]`: dlouhé běhy a jejich srovnání s odhadem ze začátku, od nejnovějšího. Běžící má `isOpen`.
- `NextAdvice.chores` a `UnattendedAdvice.chores` jsou drobnosti, které jde udělat hned: volné body v Astrology, zralá úroda, prázdné záhony a návrhy pro Farming a Ranching. Co ještě nejde (`isReady` je `false`), v nich není.
- `NextAdvice.gaps` a `UnattendedAdvice.gaps` jsou všechny levely a předměty, které chybí jinde. Důvod `gap` má návrh, který některý z nich doplní. Když jde o předmět, je v `SkillStep.targetItem`, kolik ho je potřeba. Stejně ho má i návrh, který vyrábí nebo sbírá předmět do plánu.
- `GoalStep.fight` mají kroky, které jde splnit souboji s jedním nepřítelem, i když na něj hráč ještě nemá.
- `GoalStep.making` mají předměty, které dává jedna činnost ve skillu. `quantity` je, kolik jich ještě chybí. Podle něj se krok dostane do návrhů a doplněk ho umí pustit.
- `GoalStep.combat` mají kroky na řadě, které splní souboj vhodný bez dozoru. `needsFood` říká, že ho postava přežije jen s jídlem. `setup` říká, co musí hráč udělat před ním: převléknout se, vybrat kouzlo nebo nasadit jídlo. Prázdné znamená, že souboj může začít hned.
- `FightOption` má totéž v `setup`, k tomu `wornFood` (výdrž nasazeného jídla, `food` je nejlepší z banky) a `stance` s názvem postoje ve hře.
- `FightLoadout` (`GoalStep.loadout`, `FightOption.loadout`, `IdleCheck.loadout`) je celá výbava, se kterou souboj počítal: vybavení, postoj, kouzlo, modlitby, opasek a jídlo. Modlitby a opasek vybírá appka z toho, co hráč má a co vystačí aspoň hodinu (`src/engine/aids.ts`); `aidsLastMs` říká, na jak dlouho to celé vystačí. Na `FightOption` a `IdleCheck` je `aidsLastMs` vyplněné, jen když bez nich souboj není bezpečný, a pak omezuje i délku hraní bez dozoru. Null mají kroky bez boje, dungeony (každý nepřítel má jinou sestavu) a bojový trénink, dokud na něj nedojde řada.
- `Goal` typu `slayerTask` bere počet zbývajících zabití z `GameState.slayerTasks`. Bez nedokončeného úkolu na nepřítele je cíl nemožný.
- `Goal` typu `enemy` a `action` nikdy není splněný. Poslední krok je na řadě, jakmile na něj hráč má.
- `GET /api/advice/skills` rozdělí skilly na `supported`, `passive` (rostou na pozadí) a `unsupported` s důvodem. Stejný důvod vrací chyba `UNSUPPORTED`. `withoutModel` vyjmenuje akce bez modelu uvnitř podporovaného skillu.
- `GET /api/advice/passive` vrací `PassiveAdvice`: co teď běží, kolik XP za hodinu to dává a možnosti po skupinách. `visitHours` je interval sklizně ve Farmingu, nad 0 a nejvýš 168. Bez něj se sklízí hned. K přehledu přidá `tips`: všechny návrhy, i ty, na které zatím něco chybí. `xpPerHour` říká, kolik by přinesly. Jiný než pasivní skill vrátí `UNSUPPORTED`.
- `ActionAdvice.correction` je oprava z měření a v `computed` má XP za hodinu bez ní.
- Vyřazené skilly si pamatuje prohlížeč a posílá je v parametru `exclude`. Server ani save se nemění.
- Při shodě rozhoduje `skill`, potom `recipe`, abecedně.

- `FightEstimate` popisuje opakované souboje s jedním nepřítelem v současném vybavení. Je vždy `estimate`.
- `GearReport` porovnává styly proti jednomu nepříteli. Každý `GearAdvice` nese sestavu, změny po slotech, celý `FightEstimate`, bezpečnost a zásobu střeliva nebo run. Styl bez použitelné sestavy je v `unavailable` s důvodem.
- `EnemyReport` dělí nepřátele na `recommended`, `risky` s důvody a `unavailable`. U XP jde o součet bojových skillů bez Slayeru, GP je bez ceny jídla, střeliva a run.
- `GET /api/advice/gear` vrací `GearCheck`: k sestavám přidá rizika hraní bez dozoru, zásobu jídla, styl vhodný bez dozoru (`recommended`) a důvod, proč je nepřítel zamčený (`locked`). Může se zeptat i na zamčeného nepřítele.
- `UpgradeReport` má u každého návrhu způsob získání. Kusy, které by pomohly, ale teď je získat nejde nebo appka zdroj nezná (truhly, dungeony, questy), jsou v `unreachable`.
- `UpgradeAdvice.estimatedMs` je `null`, když chybí peníze nebo surovina bez dostupného zdroje.
- `GoalPlan` má kroky seřazené tak, že `dependsOn` míří jen na kroky před nimi. `id` kroku se po změně stavu nemění, splněný krok má `done: true`. Rozpad věci, která už je v bance, plán neuvádí a z více splněných levelů jednoho skillu nechá jen nejvyšší.
- `GoalPlan.estimatedMs` sčítá jen známé časy, `unknownSteps` říká, kolik nehotových kroků čas nemá. Nemožný cíl nese důvod: chybějící zdroj, kruh, krok questu, který už minul, nebo level nad maximem.
- `GoalStep.ready` znamená, že krok není hotový, ale všechno, na čem závisí, už ano. `training` mají jen kroky, které zvyšují level skillu.
- `slayerTasks` drží úkol od každého mastera, `active` označuje zrovna vybraného.
- `winnable: false` znamená, že nepřítele nejde zranit nebo je souboj neúměrně dlouhý. Časy a zisky jsou pak nula.
- `survivalChance` platí pro jeden souboj s plným zdravím a bez jídla. `hardestHitTaken` zahrnuje i zvláštní útoky.
- Bez zbraně postava bojuje pěstmi. Magic bez vybraného kouzla spočítat nejde a výsledek je `null`.

## C-05 HTTP API
Server naslouchá na `127.0.0.1` a savy kontroluje každou sekundu. `/api/events` pošle aktuální situaci hned po připojení. Všechny odpovědi kromě `/api/events` mají obálku `ApiResponse<T>`.

| Endpoint | Parametry | Use case |
|---|---|---|
| `GET /api/characters` | – | UC-01 |
| `GET /api/state` | `character` | UC-01 |
| `GET /api/items` | – | UC-01 |
| `GET /api/enemies` | – | UC-09 |
| `GET /api/events` | `character` | UC-02 |
| `GET /api/advice/skills` | – | UC-03 |
| `GET /api/advice/skill` | `character`, `skill`, `metric` | UC-03, UC-06 |
| `GET /api/advice/passive` | `character`, `skill`, `visitHours` (nepovinný) | UC-03 |
| `GET /api/advice/unattended` | `character`, `hours` (víc než 0, nejvýš 72), jinak stejné jako u `next` | UC-11 |
| `GET /api/advice/next` | `character`, `exclude` (opakovaně), `fights` (`1`), `goal` (nepovinný `Goal` jako JSON) | UC-04 |
| `GET /api/measurements` | `character`, `skill` (nepovinný) | UC-05 |
| `GET /api/advice/gear` | `character`, `enemy` | UC-07 |
| `GET /api/advice/upgrades` | `character`, `enemy` | UC-08 |
| `GET /api/advice/enemies` | `character`, `goal`, `item` (jen pro `goal=drop`) | UC-09 |
| `GET /api/goals` | `character` | UC-10 |
| `POST /api/goals/plan` | `character`, tělo `Goal` | UC-10 |
| `GET /api/progress` | – | UC-10 |

`GoalStep.measure` říká, které číslo ve hře krok měří, kde bylo při sestavení plánu a kam má dojít. Obrazovka Cíle z něj při každém uložení hry spočítá procenta a zbývající čas, i když se plán ještě přepočítává. U tréninku si prohlížeč pamatuje, s kolika XP krok začal.

`GoalPlan.past` jsou kroky splněné od prvního otevření cíle. Server je pozná z každého nového savu a ukládá je do `plan-history.json` vedle `runs.json` (`--plan-history`). Další plán už je znát nemusí, třeba když se vytěžené uhlí spotřebuje.

Server hotový plán drží. S dalším savem v něm jen posune počty a časy (`src/engine/refresh-plan.ts`). Znovu ho hledá, když se splní krok, změní level, vybavení nebo jiná věc, na které cesta závisí, a nejpozději po deseti minutách herních savů. Stejný plán používají i návrhy.

`GET /api/goals` vyjmenuje dungeony a questy, které hra nabízí a hráč je nemá hotové. Zvolený cíl i s úpravami plánu (`avoid`, `prepare`) si pamatuje prohlížeč pro každou postavu zvlášť, server ho neukládá. Nesplnitelný cíl není chyba, vrátí se `GoalPlan` se stavem `impossible`.

Rady k boji a plán k cíli trvají i vteřiny, proto se počítají mimo hlavní vlákno a server mezitím odpovídá. Výsledek se pamatuje pro daný save. Sestavy na jednotlivé nepřátele se pamatují déle, dokud se nezmění něco, na čem souboj závisí: bojové levely, použitelné vybavení, střelivo, runy nebo bonusy (`src/engine/gear-memo.ts`). Větší průzkum nepřátel si rozdělí až čtyři pomocná vlákna (`src/server/scout-crew.ts`). Co nestihnou, dopočítá se bez nich, výsledek je vždy stejný. Když se prohlížeč přestane ptát dřív, než výpočet začne, výpočet se zahodí.

`character` je nepovinný, pokud existuje jediná postava.

| Kód chyby | HTTP | Kdy |
|---|---|---|
| `INVALID_REQUEST` | 400 | Chybný nebo chybějící parametr |
| `FORBIDDEN` | 403 | Cizí `Host` nebo `Origin` |
| `NOT_FOUND` | 404 | Neznámá adresa nebo metoda |
| `UNKNOWN_ID` | 404 | Postava, skill, předmět nebo nepřítel neexistuje |
| `SAVE_NOT_FOUND` | 404 | Nenalezen žádný save |
| `UNSUPPORTED` | 422 | Appka pro tento skill nemá model |
| `GAME_NOT_FOUND` | 503 | Nenalezena instalace hry |
| `STATE_NOT_READY` | 503 | Ještě se nepodařilo načíst platný stav |
| `INTERNAL` | 500 | Neočekávaná chyba, bez interních detailů |

## C-06 Místní doplněk
Rádce sám hru neovládá. Při startu ale připojí modul `~/Library/Application Support/melvor2-advisor/automation.mjs`, pokud existuje (jinou cestu zvolí `--automation`). Repozitář žádný doplněk neobsahuje. Bez něj vrací `GET /api/automation` hodnotu `null` a záložka Automatika ani tlačítko Pustit ve hře se neukážou.

Modul exportuje funkce z `AutomationAddon` v `src/contracts/automation.ts`:

- `status()` vrátí podporované skilly, co právě běží a poslední záznamy.
- `watch(request, context)` začne hlídat hru. Požadavek nese počet hodin (nejvýš 24), vyřazené skilly, cíl a jestli jde jen o zkoušku nanečisto.
- `launch(request, context)` pustí jednu akci.
- `stop()` vypne, co běží.

`watch` a `launch` vrátí `null`, nebo důvod odmítnutí. Ten server pošle jako `INVALID_REQUEST`. `context` obsahuje adresu rádce a ID postavy.

| Endpoint | Tělo |
|---|---|
| `GET /api/automation` | – |
| `POST /api/automation/watch` | `WatchRequest` |
| `POST /api/automation/launch` | `LaunchRequest` |
| `POST /api/automation/stop` | – |

Když `AutomationStatus.skills` obsahuje `MelvorBase:Combat`, doplněk pouští i souboje. Smí jen ty, které mají prázdné `setup`. U soubojů s `needsFood` musí hlídat, aby jídlo nedošlo.

`LaunchRequest.product` říká, kolik kusů do plánu ještě chybí. Doplněk podle toho může výrobu omezit, bez něj akce běží, dokud ji něco nezastaví.

`LaunchRequest.level` je level, na kterém má trénink skončit. `WatchRequest.first` je krok, který si hráč v plánu vybral. Doplněk jím začne a potom pokračuje podle plánu. Souboj smí pustit jen tehdy, když je i mezi návrhy rádce.

`WatchRequest.startNow` pustí první krok plánu hned, i místo běžící akce, a chce vyplněný `goal`. `AutomationRun.goal` říká, podle kterého plánu doplněk jede, stav kroků si z něj a z běžící akce odvodí obrazovka Cíle.

Pokyny server přijme jen jako `application/json` z vlastní stránky. Cíl a vyřazené skilly si pamatuje prohlížeč, doplněk proto dostane jejich stav při zapnutí.

## Změny kontraktů
1. Nejdřív se změní typ a tento dokument, potom implementace, vše v jednom commitu.
2. Nová hodnota ve výčtu vyžaduje úpravu všech míst, která ho zpracovávají.
3. Nový poznatek o formátu savu musí uvést, na kolika souborech a verzích byl ověřen.
