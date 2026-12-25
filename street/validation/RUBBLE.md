# Sensibilità all’attrito delle macerie

I due replay usano l’impulso nominale da 2,4 m, una griglia da 0,5 m, un passo di 0,01 s e fotogrammi ogni 0,25 s. Il confronto prende come riferimento il [caso accoppiato distribuito](../../public/street/coupled/summary.json), con coefficiente di Manning delle macerie pari a 0,10.

I replay impostano il coefficiente a 0,05 o 0,15 nelle celle attivate dopo il cedimento. La geometria prescrive varchi passanti da 4,5 m. Ciascun replay ricalcola gli istanti di cedimento con il proprio campo idraulico.

Il picco stradale è misurato al centro della carreggiata, a x = z = 0. Per ogni transetto, l’estensione va dalla battigia iniziale alla cella più interna che raggiunge almeno 5 cm d’acqua. Mediana e massimo sono calcolati sui 513 transetti.

## Risultati

Le differenze tra parentesi sono rispetto al caso pubblicato.

| Manning delle macerie | Cedimenti | Picco al centro strada | Estensione mediana | Estensione massima |
| --- | ---: | ---: | ---: | ---: |
| 0,05 | 14 | 2,639 m (−0,002 m) | 112,0 m (+1,5 m) | 126,5 m (+1,0 m) |
| 0,10, pubblicato | 14 | 2,641 m | 110,5 m | 125,5 m |
| 0,15 | 14 | 2,644 m (+0,003 m) | 109,5 m (−1,0 m) | 124,0 m (−1,5 m) |

I 14 cedimenti interessano gli stessi negozi. Lo scarto massimo negli istanti di cedimento è 0,0083 s in entrambe le varianti. Gli istanti di apertura idraulica coincidono sui fotogrammi da 0,25 s, tra 26,50 e 28,75 s. Il picco stradale cade a 31,50 s in tutti e tre i replay.

Con Manning 0,05 l’acqua avanza da 0,5 a 2,5 m in più in ciascun transetto. Con Manning 0,15 avanza da 0,5 a 2,5 m in meno. Nei tre replay nessun transetto raggiunge il bordo terrestre a 5 cm. Quote e primi 107 fotogrammi di profondità e velocità, fino alla prima apertura, coincidono con i campi pubblicati. Il massimo CFL è 0,454938 in tutti i casi.

Per questi tre valori di attrito, l’effetto più evidente è sull’estensione dell’allagamento. Il confronto è condizionato alla geometria e all’onda sintetica del caso da 2,4 m.

## Riproduzione

Il comando va eseguito dalla radice del progetto con Python 3.11 o successivo, NumPy e un compilatore C++17.

```sh
python3 -B street/validation/rubble_sensitivity.py
```

Lo script verifica gli archivi pubblicati contro il loro riepilogo, poi compila ed esegue le due varianti in serie in `.cache/b-rubble/`. Usa `generate.solver_source` con 25 sottopassi per fotogramma e copia entrambi gli header in una cartella temporanea per ogni replay. Scrive i dati del confronto in [rubble-results.json](rubble-results.json).
