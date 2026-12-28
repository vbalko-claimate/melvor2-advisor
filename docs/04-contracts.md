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
  …        další hlavička (nerozluštěno)
  int32    počet entit
  Entity[]
  byte[]   trailer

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
| `<skill>/Experience` | `float64` XP | přečteno, hodnoty porovnat s hrou |
| `Bank/Wallet` | `int32` počet, pak `int64` množství + `string` měna | přečteno, hodnoty porovnat s hrou |
| `Bank/Inventory` | 22 bajtů neznámých, `int32` počet, pak `int32` množství + 2 bajty neznámé + `string` předmět; zbytek neznámý | sedí na všech 14 souborech |
| `Combat/Equipment` | `int32` počet, pak `string` slot + `int32` délka + data slotu; následují loadouty | přečteno na jednom souboru |

Data slotu ve vybavení: `int32` množství, dva příznakové bajty, a pokud je slot obsazený, `string` předmět. Množství `-1` se objevilo u prázdného slotu a u slotu obsazeného předmětem odjinud. Přesný význam příznaků ověří task T-07.

### Nejasné části
- Začátek seznamu entit za hlavičkou. Prototyp ho našel podle názvu první entity `MelvorBase:OfflineProgress`.
- Trailer: obsahuje název běžící entity a 32 bajtů, které vypadají jako kontrolní součet.
- Bajt za komponentami skillu.

### Pravidla čtení
1. Soubor se otevírá jen pro čtení.
2. Každá délka se před použitím ověří proti konci nadřazeného bloku.
3. Neznámá komponenta se přeskočí a zapíše do `diagnostics`.
4. Neznámá verze není chyba, pokud struktura sedí. Přidá se `UNKNOWN_SAVE_VERSION`.

## C-02 Stav postavy
- `diagnostics` říká, co chybí. Prázdné pole `bank` bez diagnostiky znamená prázdnou banku.
- `level` je `null`, dokud task T-09 neověří převod z XP.
- ID, které není v herních datech, ve stavu zůstane a přidá se `UNKNOWN_GAME_ID`.

## C-03 Herní data
**Zdroj:** `Data/Packages/MelvorBase.json` uvnitř `Melvor2.pck` (Godot PCK, formát 4). Adresář balíku i soubor jsou nešifrované. Poloha se vždy čte z adresáře balíku.

- Objekty jsou v `Objects.<Typ>[]` a mají lokální `Id`. Normalizace doplní jmenný prostor z pole `Namespace`.
- Skill receptu se bere z `EntityConfig.<skill>.Recipes`, ne z názvu.
- Požadavek s `IsOr: true` je do vyřešení sémantiky `unsupported`.
- Nic z herních dat se neukládá do repozitáře.

## C-04 Doporučení
- `confidence` celého výsledku odpovídá nejslabšímu použitému vzorci.
- Bonus s `unsupportedCondition: true` patří do `notApplied` s důvodem.
- `unknown` požadavek se nikdy nevydává za `met`.
- Při shodě rozhoduje `recipe`, potom `skill`, abecedně.

## C-05 HTTP API
Server naslouchá na `127.0.0.1`. Všechny odpovědi kromě `/api/events` mají obálku `ApiResponse<T>`.

| Endpoint | Parametry | Use case |
|---|---|---|
| `GET /api/characters` | – | UC-01 |
| `GET /api/state` | `character` | UC-01 |
| `GET /api/events` | `character` | UC-02 |
| `GET /api/advice/skill` | `character`, `skill`, `metric` | UC-03, UC-06 |
| `GET /api/advice/next` | `character`, `exclude` (opakovaně) | UC-04 |
| `GET /api/measurements` | `character`, `skill` (nepovinný) | UC-05 |
| `GET /api/advice/gear` | `character`, `enemy` | UC-07 |
| `GET /api/advice/upgrades` | `character`, `enemy` | UC-08 |
| `GET /api/advice/enemies` | `character`, `goal`, `item` (jen pro `goal=drop`) | UC-09 |
| `POST /api/goals/plan` | `character`, tělo `Goal` | UC-10 |

`character` je nepovinný, pokud existuje jediná postava.

| Kód chyby | HTTP | Kdy |
|---|---|---|
| `INVALID_REQUEST` | 400 | Chybný nebo chybějící parametr |
| `UNKNOWN_ID` | 404 | Postava, skill, předmět nebo nepřítel neexistuje |
| `SAVE_NOT_FOUND` | 404 | Nenalezen žádný save |
| `UNSUPPORTED` | 422 | Appka pro tento skill nemá model |
| `GAME_NOT_FOUND` | 503 | Nenalezena instalace hry |
| `STATE_NOT_READY` | 503 | Ještě se nepodařilo načíst platný stav |
| `INTERNAL` | 500 | Neočekávaná chyba, bez interních detailů |

## Změny kontraktů
1. Nejdřív se změní typ a tento dokument, potom implementace, vše v jednom commitu.
2. Nová hodnota ve výčtu vyžaduje úpravu všech míst, která ho zpracovávají.
3. Nový poznatek o formátu savu musí uvést, na kolika souborech a verzích byl ověřen.
