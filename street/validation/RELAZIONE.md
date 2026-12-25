# Sensibilità del fronte costiero alla risoluzione

Con l’impulso pubblicato da 2,4 m, il passaggio da 0,5 a 1 m riduce l’estensione a 5 cm sui 257 transetti comuni e con la stessa battigia. La mediana passa da **95,5 a 91,5 m** (−4,2%) e il massimo da **108 a 104,5 m**. Alla stessa soglia il fronte si sposta verso il mare di 4 m come mediana delle differenze per transetto. Il picco al centro della strada scende di 4,6 cm e arriva 0,75 s più tardi.

## Metodo

La replica usa una copia byte per byte di [bore.cpp](../bore.cpp). La variante a 1 m usa lo stesso solutore, profilo di spiaggia, impronte, condizioni al contorno e impulso. I centri estremi restano a x = −128 e 128 m e z = −108 e 120 m. Entrambe le griglie integrano con un passo di 0,01 s fino a 60 s e salvano un fotogramma ogni 0,25 s. Le griglie sono rispettivamente di 513 × 457 e 257 × 229 celle.

Il fronte è il centro di cella più interno che raggiunge la soglia in almeno un fotogramma. La battigia comune è il centro della prima cella inizialmente bagnata sulla griglia a 0,5 m, in ciascuno dei 257 transetti condivisi. Per isolare l’effetto del campionamento, si ripete la misura del fronte della griglia fine usando solo i punti che coincidono con i centri della griglia a 1 m, anche lungo z. Il riferimento della battigia resta lo stesso. Le distanze descrivono la massima estensione raggiunta nel tempo sui singoli transetti.

## Risultati

| Soglia | Estensione 0,5 m, mediana / max | Estensione 0,5 m campionata a 1 m, mediana / max | Estensione 1 m, mediana / max |
| --- | ---: | ---: | ---: |
| 2 cm | 97,0 / 109,5 m | 96,5 / 109,0 m | 92,0 / 105,5 m |
| 5 cm | 95,5 / 108,0 m | 95,5 / 108,0 m | 91,5 / 104,5 m |
| 10 cm | 93,0 / 105,5 m | 93,0 / 105,0 m | 89,0 / 102,0 m |

A 5 cm, lo scarto assoluto del fronte per transetto è in media di 3,944 m e raggiunge 7,5 m. Sui medesimi centri in x e z scende a 3,735 m in media e a 7,0 m al massimo. Usando invece la battigia iniziale propria di ciascuna griglia, come nel [manifesto](../../public/street/manifest.json), le mediane sono 95,5 e 92,0 m e i massimi 108 e 105 m. La battigia propria delle due griglie differisce al massimo di 0,5 m sui transetti comuni. Nessun fronte raggiunge il bordo a terra sui 257 transetti, a nessuna delle tre soglie.

| Centro strada a x = 0 e z = 0 m | 0,5 m | 1 m |
| --- | ---: | ---: |
| Primo fotogramma con almeno 5 cm d’acqua | 25,75 s | 26,00 s |
| Profondità massima campionata | 2,953 m | 2,907 m |
| Tempo del picco campionato | 31,50 s | 32,25 s |

## Raffinamento a 0,25 m

La prova a 0,25 m usa 1025 × 913 celle e un passo temporale di 0,005 s. Un calcolo aggiuntivo a 0,5 m usa lo stesso passo temporale ridotto. Il confronto tra i due calcoli a 0,5 m misura l’effetto di dimezzare il passo temporale a griglia fissa. Il confronto tra 0,5 m e 0,25 m a 0,005 s misura l’effetto del raffinamento spaziale a passo temporale fisso.

Le prove aggiuntive usano l’impulso da 2,4 m, gli stessi centri estremi e lo stesso intervallo di salvataggio di 0,25 s. Le quote del fondo e le profondità iniziali coincidono sui centri in comune. Le misure del fronte si confrontano sui 257 transetti già usati sopra, con la battigia della replica da 0,5 m a 0,01 s. Per confrontare i fronti sui medesimi centri anche lungo z, il riepilogo include il fronte a 0,25 m ricampionato sui soli centri della griglia a 0,5 m.

A 5 cm, dimezzare il passo temporale a 0,5 m lascia invariati la mediana (95,5 m) e il massimo (108 m) dell’estensione. Lo scarto assoluto del fronte è di 0,099 m in media e di 0,5 m al massimo. Il picco al centro della strada scende da 2,953 a 2,952 m e cade nello stesso fotogramma.

| Soglia | Estensione 0,5 m, mediana / max | Estensione 0,25 m, mediana / max | Scarto assoluto del fronte, media / max |
| --- | ---: | ---: | ---: |
| 2 cm | 97,0 / 109,0 m | 99,5 / 110,5 m | 2,665 / 4,75 m |
| 5 cm | 95,5 / 108,0 m | 98,0 / 109,0 m | 2,533 / 4,75 m |
| 10 cm | 93,0 / 105,5 m | 95,5 / 106,5 m | 2,419 / 4,50 m |

La tabella confronta le due griglie a passo temporale di 0,005 s. A 5 cm il raffinamento a 0,25 m sposta il fronte verso terra di 2,5 m come mediana per transetto. Sui medesimi centri anche lungo z, lo scarto assoluto è di 2,434 m in media e di 4,5 m al massimo. Nessun fronte raggiunge il bordo terrestre sui 257 transetti, per tutte le soglie. Al centro della carreggiata, il picco passa da 2,952 a 2,894 m e da 31,50 a 31,25 s. Il primo fotogramma con almeno 5 cm d’acqua passa da 25,75 a 25,50 s.

## Riproduzione

Dalla radice del progetto, con Python 3.11 o successivo, NumPy e un compilatore C++17 su una macchina little-endian, esegui i comandi seguenti. La verifica è stata eseguita su macOS arm64 con Python 3.12, NumPy 1.26.4 e Apple Clang 15.

```sh
mkdir -p .cache/b-resolution
python3 street/validation/resolution.py > .cache/b-resolution/risultati.json
cmp street/validation/risultati.json .cache/b-resolution/risultati.json
```

Lo script compila ed esegue entrambi i casi in cartelle temporanee sotto `.cache/b-resolution/`. Verifica le impronte SHA-256 di profondità e velocità della replica contro gli archivi pubblicati decompressi e controlla che le tre metriche riepilogative della replica a 5 cm coincidano con il manifesto. Due esecuzioni integrali con lo stesso ambiente hanno prodotto un [riepilogo JSON](risultati.json) identico. `street/bore.cpp` e gli archivi pubblicati conservano le impronte iniziali.

Per eseguire la replica, il controllo temporale e il raffinamento spaziale in sequenza, usa la modalità opzionale.

```sh
python3 street/validation/resolution.py --refine > .cache/b-resolution/raffinamento.json
cmp street/validation/raffinamento.json .cache/b-resolution/raffinamento.json
```

La sequenza ha richiesto circa 6 minuti sul Mac di prova. Le impronte delle varianti sono nel [riepilogo del raffinamento](raffinamento.json). Un ricalcolo indipendente sui binari ha confermato impronte, campioni iniziali, fronti e misure al centro della strada.

## Limiti

Le differenze misurano la sensibilità combinata allo schema discretizzato e al modo in cui ciascuna griglia rappresenta terreno, ostacoli e bordi. A parità di coordinate dei centri estremi, rispetto alla griglia da 0,5 m le facce esterne si spostano di 0,25 m verso l’esterno a 1 m e di 0,125 m verso l’interno a 0,25 m. Il rapporto fra passo temporale e spaziale cambia anche a passo temporale fisso. I valori dipendono dalle soglie, dall’arrotondamento delle profondità al millimetro e dalla cadenza di 0,25 s. La misura della cella più interna per transetto può includere sacche bagnate da flussi laterali.

Il controllo temporale riguarda un solo dimezzamento alla risoluzione di 0,5 m. Le tre risoluzioni forniscono due confronti spaziali a passi temporali fissati su due valori diversi. Una stima dell’ordine di convergenza richiederebbe una sequenza a passo temporale comune sufficientemente piccolo e ulteriori controlli sugli effetti di soglie, ostacoli e perimetro. Il modello resta un caso sintetico e questa prova costituisce una verifica interna della sensibilità. La validazione per Kuta nel 1977 richiederebbe dati indipendenti e una rappresentazione del sito e della sorgente storici.
