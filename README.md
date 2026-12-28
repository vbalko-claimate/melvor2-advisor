# Melvor 2 Advisor

Lokální rádce pro **Melvor Idle 2**. Přečte aktuální stav postavy ze savu a navrhne, co trénovat, jaké vybavení si vzít a jak se dostat k cíli.

> **Stav:** návrh. Repozitář zatím obsahuje dokumentaci a typové kontrakty, ne funkční aplikaci.

## Principy

- **Jen čtení.** Appka nikdy nezapisuje do savu, neovládá hru a nečte přihlašovací token.
- **Lokálně.** Stav postavy neopouští počítač.
- **Počítá kód, ne LLM.** Každé doporučení jde rozepsat na vstupy a vzorec.
- **Přiznaná nejistota.** Neověřený vzorec nebo nezapočtený bonus je u výsledku vidět.

## Dokumentace

1. [Use cases](docs/01-use-cases.md): co má appka umět a jak poznáme, že to umí
2. [Plán](docs/02-plan.md): rozsah, milníky, rizika
3. [Design plán](docs/03-design-plan.md): architektura, výpočty a obrazovky
4. [Kontrakty](docs/04-contracts.md): formát savu, datové typy a HTTP API
5. [Tasky](docs/05-tasks.md): práce rozdělená na ověřitelné kroky

Typy jsou v [`src/contracts`](src/contracts/index.ts).

## Právní poznámka

Neoficiální fanouškovský projekt bez vazby na Games by Malcs. Repozitář neobsahuje herní data, grafiku ani savy. Appka je čte z vlastní instalace uživatele.
