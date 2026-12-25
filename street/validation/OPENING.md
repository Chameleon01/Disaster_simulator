# Sensibilità idraulica all’apertura di una porta

Due copie del [solutore della scena stradale](../bore.cpp) usano la stessa spiaggia sintetica, lo stesso impulso principale di 2,4 m e la stessa griglia di 513 × 457 celle da 0,5 m, con passo temporale di 0,01 s. Nel caso base i negozi sono impermeabili. Nel secondo caso, a **29,00 s**, si apre una porta larga **1,50 m** sulla facciata a mare del negozio centrale. Il tempo è imposto per la prova ed è scelto durante il passaggio della piena.

Il solutore attiva tre celle di soglia con centri a x = −0,5, 0 e 0,5 m, z = −8,5 m, insieme a 168 celle interne. L’area complessiva disponibile all’acqua è 42,75 m². Tre pareti impermeabili e la parte chiusa della facciata delimitano il vano. Gli altri negozi hanno impronte impermeabili in entrambi i casi. Le celle appena attivate sono asciutte e con quantità di moto nulla. Al passo successivo ricevono acqua attraverso le tre facce della soglia, con lo stesso flusso numerico usato nel resto della griglia. Il pavimento adotta la quota e la scabrezza già definite dal solutore.

La prova è riproducibile da radice con Python 3.11 o successivo e un compilatore C++17. Sorgente strumentato, serie e risultati JSON sono scritti in `.cache/b-opening/run-*/`.

```sh
python3 street/validation/opening.py
```

## Prima e dopo

Le cinque sonde coincidono per tutti i passi fino a 29,00 s incluso. Lo stato nativo in tutte le celle, registrato immediatamente prima di aprire la porta, ha lo stesso SHA-256 nei due casi.

| Sonda (x, z) in metri | A 29,00 s, entrambi i casi, h / velocità | A 30,00 s, base, h / velocità | A 30,00 s, porta aperta, h / velocità |
| --- | ---: | ---: | ---: |
| Interno (0, −12) | Base solido / aperto asciutto | Cella solida | 0,355 m / 4,627 m/s |
| Fronte (0, −8) | 2,891 m / 0,930 m/s | 3,081 m / 0,857 m/s | 2,435 m / 2,129 m/s |
| Strada, verso mare (0, 0) | 0,814 m / 5,825 m/s | 0,835 m / 5,203 m/s | 0,834 m / 5,205 m/s |
| Vicolo a lato (5, −11,5) | 1,260 m / 4,712 m/s | 1,447 m / 4,173 m/s | 1,438 m / 4,153 m/s |
| Dietro il negozio (0, −20) | ≈0 m / — | 0,021 m / — | 0,021 m / — |

La tabella seguente riporta, tra 29,01 e 60,00 s, le differenze aperto meno base di maggior valore assoluto e il loro istante. La velocità è il modulo orizzontale √(vx² + vz²). Il confronto di velocità richiede almeno 5 cm d’acqua in entrambi i casi. I dati sono campionati a ogni passo nativo, anche sul lato a terra oltre la fascia delle velocità esportate per la scena.

| Sonda | Δ profondità | Istante | Δ modulo velocità | Istante |
| --- | ---: | ---: | ---: | ---: |
| Fronte | −0,907 m | 29,20 s | +1,838 m/s | 47,92 s |
| Strada, verso mare | −0,360 m | 31,02 s | +0,874 m/s | 30,92 s |
| Vicolo a lato | −0,046 m | 30,82 s | −0,086 m/s | 30,69 s |
| Dietro il negozio | −0,0068 m | 32,55 s | −0,088 m/s | 33,23 s |

Già a 29,25 s davanti alla porta la profondità passa da 2,969 a 2,072 m, mentre la velocità sale da 0,942 a 2,082 m/s. Al centro della strada, l’effetto misurato raggiunge i massimi più tardi. Sul retro, a 32,55 s la profondità passa da 0,1934 a 0,1866 m. Nella configurazione provata, l’acqua che raggiunge il retro deve passare per i lati del blocco.

## Bilancio

Il volume interno è zero all’attivazione, 0,116 m³ dopo un passo, 9,66 m³ a 30,00 s e 65,08 m³ al massimo campionato a 38,75 s. A 60,00 s il volume residuo nel vano è 26,75 m³. Lo scarto massimo tra il volume interno e l’integrale del flusso netto alle tre facce della porta è 1,42 × 10⁻¹⁴ m³. Sull’intero dominio, lo scarto massimo tra la variazione di volume e il flusso netto al bordo marino è 2,18 × 10⁻¹¹ m³ in ciascun caso. I bilanci sono campionati ogni 0,25 s e anche al primo passo dopo l’apertura.

## Implicazione per la scena

Nel rendering a senso unico, il campo idraulico precalcolato guida l’aspetto degli edifici. L’esperimento mostra quanto un cambio di permeabilità può alterare il campo vicino a una sola facciata, con effetti minori oltre il blocco in questa configurazione. L’effetto dipende dalla posizione e dall’ampiezza della porta, dall’istante imposto e dalla geometria del vano. I numeri descrivono questa prova idraulica. Stimare l’istante o il modo di cedimento richiederebbe un modello strutturale separato e dati sugli edifici.
