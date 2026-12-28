# UI návrh

Klikací prototyp: [`design/prototype.html`](../design/prototype.html). Otevře se přímo v prohlížeči, bez instalace.

Názvy a základní hodnoty akcí odpovídají hře. Postava, její stav, bojová čísla a bonusy jsou vymyšlené. Lišta „Stav ukázky“ přepíná stavy z [design plánu](03-design-plan.md) a do appky nepatří.

## Obrazovky

| Obrazovka | Na co odpovídá | Use cases | Task |
|---|---|---|---|
| Teď | Co mám dělat a jak dlouho to potrvá? | UC-01, UC-02, UC-04, UC-05 | T-12, T-19 |
| Skilly | Která akce je v tomto skillu nejlepší? | UC-03 | T-18 |
| Vybavení | Co si vzít, co si pořídit a s kým bojovat? | UC-07, UC-08, UC-09 | T-26 |
| Cíle | Jaké kroky mi zbývají? | UC-10 | T-28 |
| Rozpis výpočtu | Jak to číslo vzniklo? | UC-06 | T-18 |

## Hlavní rozhodnutí

- **Nadpis je rada.** „Těž Gold Ore“ místo „Doporučení“. Důvod a čas jsou hned pod ním.
- **Jeden hlavní návrh, dva vedlejší.** Hráč nemusí porovnávat dlouhý seznam.
- **Obrázek podle skillu.** Scéna dolu, kovárny nebo lesa ukáže typ činnosti na první pohled. Kresby jsou vlastní, ne z hry.
- **Číslo vede k výpočtu.** XP/h ve skillech i tlačítko „Jak to vyšlo“ otevřou stejný boční panel.
- **Jistota slovem.** `ověřeno`, `odhad`, `bezpečné`, `riskantní`. Barva význam jen podporuje.

## Vzhled

| Prvek | Světlý režim | Tmavý režim | Použití |
|---|---|---|---|
| Podklad | `#ffffff` | `#0e2024` | Stránka |
| Text | `#10272b` | `#eaf3f1` | Hlavní text |
| Zóna | `#e2efec` | `#17323a` | Vybraný řádek, souhrn |
| Petrolejová | `#143c42` | `#09171a` | Menu a hlavní návrh |
| Rumělková | `#c8380f` | `#ff8a62` | Hlavní akce, výběr, varování |
| Zelená | `#0f6b57` | `#7fd6bd` | Ověřeno, bezpečné, hotovo |

- **Nadpisy:** Grenze 700. **Text:** Alegreya Sans, číslice stejné šířky.
- Prototyp načítá písma z Google Fonts. Appka je musí mít přibalená, protože nemá nic posílat ven.
- Ovládací prvky mají výšku 44 px, odkazy v tabulkách 32 px.

## Chování podle šířky

| Šířka | Změna |
|---|---|
| nad 860 px | Menu vlevo, scéna vedle textu |
| do 860 px | Menu nahoře, scéna nad textem, skilly jako vodorovný seznam |
| do 600 px | Návrhy pod sebou, sloupec „Výpočet“ jen v rozpisu |

## Co prototyp neukazuje
- Výběr z více postav, přehled celé banky a loadoutů (UC-01).
- Akce s nevyhodnotitelným požadavkem (UC-03).

Výběr cíle boje (UC-09) prototyp také neukazuje. V appce je pod sestavou: přepínač XP, GP, slayer úkol a předmět, pod ním zvlášť nepřátelé bezpeční bez dozoru a jen s dozorem.

Zadání cíle (UC-10) je v appce pod plánem: přepínač level, předmět, dungeon a quest, výběr a u levelu nebo předmětu číslo. Bez cíle je výběr na obrazovce sám. Nad ním jsou zbývající kroky, hotové jsou sbalené pod nimi. Kroky, které na nic nečekají, mají štítek „na řadě“.

Farming a Ranching mají v části Skilly vlastní přehled: nahoře co běží a co čeká na hráče, pod tím volby po druzích záhonů nebo zvířata. Číslo opravené podle měření má poznámku v tabulce a vysvětlení v rozpisu.

Ostatní části se navrhnou v rámci tasků uvedených u obrazovek.
