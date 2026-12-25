# Verifica del caso accoppiato con varchi passanti

Con 14 varchi passanti il picco di profondità al centro strada scende da **2,953 a 2,641 m**. L’estensione mediana a 5 cm sale da **95,5 a 110,5 m**. Nei 14 passaggi si osserva acqua diretta verso terra lungo l’intero asse interno campionato. Dietro i negozi aperti l’acqua raggiunge le sonde esterne da **3 a 20 s prima**.

## Configurazione

Il confronto usa l’impulso sintetico principale di 2,4 m del [caso rigido pubblicato](../../public/street/manifest.json), la stessa griglia e la stessa cadenza di campionamento per le profondità. Il [generatore](generate.py) calcola la risposta strutturale durante l’integrazione con passo di 0,01 s. Dopo ogni cedimento, il solutore apre il passaggio subito dopo aver scritto il primo fotogramma che contiene l’istante del cedimento. I campi di quel fotogramma precedono quindi l’apertura.

Ogni passaggio collega facciata a mare e retro attraverso due varchi da 4,5 m, nove celle ciascuno. Le spalle e i fianchi restano impermeabili. Il vano aperto parte asciutto, conserva la quota del terreno e adotta una scabrezza di Manning di 0,10 per rappresentare la resistenza residua delle macerie. Il calcolo successivo usa la geometria modificata e il campo risultante alimenta la risposta delle strutture ancora integre.

## Misure

Le profondità si leggono sulla griglia da 0,5 m. Le velocità sono componenti orizzontali mediate sulla profondità, campionate su una griglia da 1 m. Il caso accoppiato estende la fascia fino a z = −18 m. Il confronto di velocità con il caso rigido usa la fascia comune da z = −8 a 120 m. z cresce verso mare.

Le sonde esterne si trovano in celle fluide in entrambi i casi, davanti ai varchi sulla riga z = −8 o −7 m, lungo l’asse strada a z = 0 m, nei vicoli a z = −12 m e dietro i negozi a z = −17 m. Una misura di velocità entra nei confronti solo con almeno 5 cm d’acqua. Le differenze simultanee richiedono questa condizione in entrambi i casi. Il fotogramma di arrivo a 5 cm è il primo che raggiunge la soglia.

Per i 513 transetti trasversali l’estensione a 5 cm parte dalla battigia iniziale del caso rigido e arriva al centro della cella comune più interna che raggiunge la soglia in almeno un fotogramma. L’area confrontata comprende le celle inizialmente asciutte e fluide in entrambi i casi.

Nelle celle aperte durante la prova si misura separatamente il solo campo accoppiato. Le misure seguono la linea centrale dei varchi e usano la prima riga di velocità dentro il passaggio alla facciata, una riga interna vicina a z = −12 m e l’ultima riga interna presso il retro. Il deflusso specifico locale verso terra è il prodotto della profondità per la componente di velocità diretta verso terra, in m²/s. La misura è puntuale. Misurare la portata totale richiederebbe il flusso numerico integrato sulle facce del varco.

## Profondità e velocità a confronto

Le quote del terreno coincidono esattamente. Le profondità sull’intera griglia e le velocità nella fascia comune coincidono campione per campione nei primi **107 fotogrammi**, incluso quello a 26,50 s, istante della prima apertura. I primi scostamenti compaiono nel fotogramma successivo, a 26,75 s.

| Sonde esterne | Max profondità rigido → accoppiato (m) | Δ mediana dei picchi di profondità (m) | Δ profondità simultanea di maggior modulo (m) | Δ velocità simultanea di maggior modulo (m/s) |
| --- | ---: | ---: | ---: | ---: |
| Davanti alle 14 facciate | 3,823 → 3,483 | −0,634 | −2,449 a 28,50 s | +6,962 a 28,50 s |
| Asse strada, 257 punti | 3,453 → 2,952 | −0,532 | −1,957 a 32,00 s | +4,800 a 32,75 s |
| Centro strada | 2,953 → 2,641 | −0,312 | −0,551 a 31,00 s | +1,315 a 31,00 s |
| Vicoli, 19 punti | 1,817 → 1,701 | −0,136 | +0,334 a 54,25 s | — |
| Retro esterno, 14 punti | 0,770 → 1,331 | +0,361 | +1,318 a 32,75 s | — |

Al centro strada i due massimi di profondità cadono a 31,50 s. L’arrivo a 5 cm è a 25,75 s e il picco della velocità è 7,434 m/s a 26,25 s in entrambi i casi. Il massimo scarto di velocità sull’asse strada si verifica al bordo laterale riflettente, x = 128 m. Davanti alla facciata a (122, −8) m, a 28,50 s, la profondità passa da 3,505 a 1,056 m e la velocità da 0,306 a 7,268 m/s.

Le sonde davanti alle facciate, sulla strada e nei vicoli registrano gli stessi arrivi a 5 cm al passo di campionamento di 0,25 s. Sul retro esterno l’anticipo varia da 3 a 20 s in tutte le 14 sonde. A (92, −17) m, a 32,75 s, la profondità passa da 0,013 a 1,331 m. Il massimo sul retro rigido si osserva a 60 s, al termine del replay.

## Passaggio attraverso le impronte

Le 14 aperture avvengono tra 26,50 e 28,75 s. Tutte le 2.847 celle attivate raggiungono almeno 5 cm d’acqua. In tutti i passaggi il retro interno registra almeno 5 cm e velocità verso terra tra 1,00 e 1,50 s dopo l’apertura. Per ciascun passaggio esiste almeno un fotogramma in cui queste condizioni valgono contemporaneamente in tutti i punti lungo l’asse interno.

Il massimo della componente di velocità verso terra al retro interno è 4,91 m/s a 29,50 s, a (122, −15) m. Il massimo deflusso specifico locale al retro è 6,955 m²/s a 31,00 s, a (92, −15) m.

## Estensione a 5 cm

| Misura | Rigido | Accoppiato |
| --- | ---: | ---: |
| Estensione mediana | 95,5 m | 110,5 m |
| Estensione massima | 108,0 m | 125,5 m |
| Area raggiunta su celle comuni inizialmente asciutte | 23.248,00 m² | 26.987,25 m² |
| Transetti con almeno 5 cm al bordo terrestre | 0/513 | 0/513 |

L’estensione aumenta da 3 a 20 m in tutti i transetti. L’aumento mediano calcolato accoppiando i transetti è di 14,5 m.

## Riproduzione

Per confrontare gli archivi distribuiti e generare il visualizzatore interattivo, esegui dalla radice con Python 3.11 o successivo e NumPy.

```sh
mkdir -p .cache/b-coupled
science/.venv/bin/python street/validation/compare_coupled.py > .cache/b-coupled/compare-results.json
cmp street/validation/coupled-results.json .cache/b-coupled/compare-results.json
science/.venv/bin/python street/validation/view_passages.py
```

Il visualizzatore `artifacts/strata-b/Confronto.html` si apre in Chrome anche senza server. Mostra le celle native dei sette lotti centrali. Il cursore seleziona il tempo e un clic imposta la stessa sonda nei due replay. Il [bilancio numerico](COUPLED_BALANCE.md) misura le portate dell’intero fronte di 25 lotti.

Lo script controlla i campi pubblicati in sola lettura e rimuove le copie decompresse al termine. Il [risultato JSON](coupled-results.json) riporta anche le misure per singola apertura e le impronte dei binari decompressi. La verifica riguarda il comportamento del modello sintetico. Quantificare l’incertezza degli istanti di cedimento e delle profondità richiederebbe geometrie, capacità strutturali e misure indipendenti.
