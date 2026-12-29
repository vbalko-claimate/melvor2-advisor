# Melvor 2 Advisor

Lokální rádce pro **Melvor Idle 2**. Přečte aktuální stav postavy ze savu a navrhne, co trénovat, jaké vybavení si vzít a jak se dostat k cíli.

> **Stav:** raný vývoj. V prohlížeči funguje živý přehled postavy a banky, doporučení pro nebojové skilly včetně výběru, který trénovat teď, výběr vybavení a nepřátel a plán k cíli (level, předmět, dungeon nebo quest). Farming a Ranching mají vlastní přehled, protože rostou na pozadí. Rychlost, kterou appka naměří během hraní, výpočet postupně zpřesňuje.

## Vyzkoušení

Potřebuješ macOS, hru ze Steamu, Node.js 22 nebo novější a pnpm.

```bash
pnpm install
pnpm start
```

Pak otevři <http://127.0.0.1:4280>. Přehled se obnovuje sám, jakmile hra uloží postup. Port změníš přes `--port`, složku se savy přes `--user-data` a datový balík hry přes `--game`.

### Aplikace pro Mac

```bash
pnpm app --install
```

Sestaví **Rádce pro Melvor** s vlastním oknem a dá ho do `~/Applications`. Server běží uvnitř aplikace, takže k ní není potřeba terminál, prohlížeč ani nainstalovaný Node.js. Zavřením okna se neukončí, to udělá až Cmd+Q. Po přihlášení se spouští, jen když to v nabídce aplikace zapneš. K sestavení je potřeba Swift z Xcode Command Line Tools a Node.js z [nodejs.org](https://nodejs.org), který jde přibalit. Záznam serveru je v `~/Library/Logs/melvor2-advisor.log`.

Co se appka naučí z měření, ukládá do `~/Library/Application Support/melvor2-advisor/learning.json`. Jiné místo zvolíš přes `--learning`. Smazáním souboru začne znovu. Vedle něj je `runs.json` s dlouhými běhy, které appka porovnává s odhadem (`--runs`), a `plan-history.json` se splněnými kroky plánů (`--plan-history`).

Stav v terminálu vypíše `pnpm state`. Umí i jeden konkrétní save (`--save <soubor>`) a strojově čitelný výstup (`--json`). Kontroly projektu spustí `pnpm check`.

## Principy

- **Jen čtení.** Appka nikdy nezapisuje do savu, sama neovládá hru a nečte přihlašovací token. Umí připojit [místní doplněk](docs/04-contracts.md#c-06-místní-doplněk), který v repozitáři není.
- **Lokálně.** Stav postavy neopouští počítač.
- **Počítá kód, ne LLM.** Každé doporučení jde rozepsat na vstupy a vzorec.
- **Přiznaná nejistota.** Neověřený vzorec nebo nezapočtený bonus je u výsledku vidět.

## Dokumentace

1. [Use cases](docs/01-use-cases.md): co má appka umět a jak poznáme, že to umí
2. [Plán](docs/02-plan.md): rozsah, milníky, rizika
3. [Design plán](docs/03-design-plan.md): architektura, výpočty a obrazovky
4. [Kontrakty](docs/04-contracts.md): formát savu, datové typy a HTTP API
5. [Tasky](docs/05-tasks.md): práce rozdělená na ověřitelné kroky
6. [UI návrh](docs/06-ui-design.md): obrazovky, vzhled a [klikací prototyp](design/prototype.html)
7. [Kontrolní sada soubojů](docs/07-combat-control.md): měření, na kterých se ověřují bojové vzorce

Typy jsou v [`src/contracts`](src/contracts/index.ts).

## Právní poznámka

Neoficiální fanouškovský projekt bez vazby na Games by Malcs. Repozitář neobsahuje datové soubory hry, její grafiku ani savy. Prototyp uvádí jen několik názvů a hodnot pro ilustraci. Appka je čte z vlastní instalace uživatele.
