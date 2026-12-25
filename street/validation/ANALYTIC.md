# Verifica del solver locale con la soluzione di Ritter

A 8 s dalla rottura di diga, usando il passo della scena stradale di 0,5 m, l’errore L1 relativo è **1,81% sulla profondità** e **6,32% sulla portata per unità di larghezza**. Il contorno di 5 cm è **4,47 m più a monte** di quello analitico, mentre quello di 5 mm è **11,17 m più a monte**. I quattro errori calano a ogni dimezzamento del passo. La variazione relativa di massa resta entro `1,8 × 10⁻¹⁶` nella prova.

## Riproduzione

Eseguire dalla radice del progetto con Python 3 e il compilatore C++17 `c++` nel `PATH`.

```sh
python3 street/validation/analytic.py
```

Lo script compila una copia temporanea di [bore.cpp](../bore.cpp) in `.cache/b-analytic/` con gli stessi flag di [bore.sh](../bore.sh). La copia mantiene i flussi di Lax–Friedrichs locali, la ricostruzione idrostatica, l’aggiornamento esplicito e la soglia numerica per le celle asciutte di `10⁻⁵ m`. La configurazione di prova usa fondo orizzontale, attrito di Manning zero, assenza di ostacoli e pareti riflettenti sui quattro lati. Le condizioni iniziali e l’output in doppia precisione sono specifici del benchmark. I file temporanei vengono rimossi alla fine.

## Soluzione di riferimento

Il dominio lungo `z` è `[−80, 100] m`. La diga è sulla faccia `z = 0`, con acqua inizialmente ferma di profondità `h₀ = 2 m` a monte (`z < 0`) e fondo asciutto a valle. Si usano tre colonne identiche nella direzione trasversale per far passare i dati attraverso il ciclo bidimensionale del solver. Il rapporto `Δt/Δz = 0,02 s/m` è costante.

Ponendo `c₀ = √(g h₀)`, con `g = 9,81 m/s²`, e `ξ = z/t`, la soluzione esatta delle equazioni delle acque basse ha tre regioni.

| Regione | Profondità `h` | Velocità longitudinale `u` |
| --- | --- | --- |
| `ξ ≤ −c₀` | `h₀` | `0` |
| `−c₀ < ξ < 2c₀` | `(2c₀ − ξ)² / (9g)` | `2(c₀ + ξ) / 3` |
| `ξ ≥ 2c₀` | `0` | `0` per convenzione sul fondo asciutto |

Nel ventaglio di rarefazione l’invariante `u + 2√(gh)` vale `2c₀` e la velocità della caratteristica è `u − √(gh) = ξ`. I due estremi si trovano a `−35,44 m` e `70,87 m` dopo 8 s, entrambi interni al dominio. Le posizioni esatte a 5 mm e 5 cm sono rispettivamente `65,56 m` e `54,06 m`, ottenute invertendo `h(z,t)`.

Lo script integra analiticamente i profili di `h` e `hu` su ciascuna cella, incluse le celle che contengono gli estremi del ventaglio. L’errore L1 è la somma delle differenze assolute tra medie numeriche e teoriche divisa per la somma dei valori assoluti teorici. Per ogni soglia di profondità si interpola linearmente tra l’ultima cella che raggiunge la soglia e la successiva. Lo scarto indicato è la posizione numerica meno quella esatta, con valori negativi verso monte. A 8 s lo script verifica il calo dei quattro errori a ogni raffinamento, una variazione relativa della massa entro `10⁻¹²` e un profilo finito, uniforme in direzione trasversale, con profondità non negative. Il fondo piano lascia nulla la correzione idrostatica dovuta al dislivello del letto.

## Risultati a 8 s

Esecuzione su Apple M3 Pro, macOS 14.3, Apple Clang 15.0.0 e Python 3.12.6. Il tempo del solver è la mediana di tre esecuzioni del solo ciclo di avanzamento. Le celle × passi includono tutte e tre le colonne e rappresentano il lavoro per una singola esecuzione.

| Δz (m) | Δt (s) | L1 profondità | L1 portata | Δ massa relativa | Scarto 5 mm (m) | Scarto 5 cm (m) | Celle × passi | Solver (s) | Compilazione (s) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 0,0200 | 2,823% | 9,511% | 0 | −12,089 | −6,327 | 216.000 | 0,0033 | 0,232 |
| 0,500 | 0,0100 | 1,806% | 6,317% | 0 | −11,169 | −4,469 | 864.000 | 0,0123 | 0,191 |
| 0,250 | 0,0050 | 1,100% | 3,975% | 0 | −9,376 | −2,406 | 3.456.000 | 0,0521 | 0,184 |
| 0,125 | 0,0025 | 0,650% | 2,416% | −1,78 × 10⁻¹⁶ | −7,279 | −1,033 | 13.824.000 | 0,2086 | 0,183 |

Passare da 0,5 a 0,125 m costa 16 volte le celle × passi in questa striscia. Lo scarto a 5 cm scende del 77% e a 5 mm del 35%. L’errore di posizione del velo più sottile rimane quindi rilevante anche quando le medie di cella sono vicine alla soluzione esatta.

La prova copre la propagazione e l’avanzamento su fondo asciutto per una geometria 1D, piana e priva di attrito. Pendenza, ostacoli, attrito e forzante al contorno dello scenario Kuta restano da verificare con casi dedicati. Gli scarti qui misurati valgono per questa configurazione e i tempi si riferiscono alla striscia di prova.
