# Lombok · confronto delle sonde in mare

Apri [Sonde costiere](http://127.0.0.1:5173/?coast=1) con il server di sviluppo attivo. Seleziona un punto e confronta le serie a 60″ e 30″. I pulsanti della cresta portano all’istante del massimo nella finestra. Il campo colorato sulla mappa resta quello di H77 a 60″. Il confronto si applica solo alla ricostruzione H77. Per simulare una sorgente diversa consulta [il comando regionale](REGIONAL.md).

**I dati descrivono la superficie marina in 24 punti al largo.** Le sonde non misurano risalita sulla spiaggia, estensione a terra o profondità sulla strada. I risultati sono didattici e non adatti a decisioni di sicurezza o evacuazione.

Per la risalita a terra consulta la [prova ipotetica di 40 minuti sull’intera isola](island/README.md). La forzante di quella prova è indipendente da H77.

## Esito sui 75 minuti

Le 24 stazioni campionano le quattro coste a intervalli irregolari. 10 punti hanno priorità nella visualizzazione. Le sei sonde a nord rimangono sotto la soglia persistente di 5 cm con entrambe le griglie. Questo lascia visibili oscillazioni più deboli. I valori sotto sono in metri, con i tempi in minuti e secondi dall’origine. Il segno accanto al tempo indica la direzione del primo superamento persistente.

| Sonda | Settore | Fondale 60″ / 30″ | Primo superamento 60″ / 30″ | Massimo 60″ / 30″ | Minimo 60″ / 30″ |
| --- | --- | ---: | ---: | ---: | ---: |
| Bayan | N | 103,6 / 97,7 | — / — | +0,002 / +0,002 | −0,017 / −0,020 |
| Labuhan Lombok | E | 34,1 / 25,5 | 59:00 (−) / 60:05 (−) | +0,038 / +0,048 | −0,085 / −0,100 |
| Ekas | S | 82,5 / 85,2 | 22:55 (+) / 26:45 (−) | +0,161 / +0,211 | −0,333 / −0,370 |
| Kuta | S | 52,9 / 52,8 | 28:30 (−) / 28:45 (−) | +0,235 / +0,234 | −0,289 / −0,344 |
| Ampenan | W | 81,3 / 68,0 | 47:40 (−) / 47:10 (−) | +0,056 / +0,064 | −0,075 / −0,068 |

- **Arrivi.** In 16 punti entrambi i calcoli superano la soglia. Lo scarto supera 60 s a Labuhan Lombok (+65 s), Sekotong (−125 s) ed Ekas (+230 s). A Ekas l’impulso positivo a 30″ supera 5 cm solo da 1385 a 1410 s, cioè per 25 s fra gli estremi campionati. Il primo intervallo valido diventa negativo. Lo scarto riguarda la soglia e non dimostra un ritardo di propagazione di 230 s. A Malimbu la massima depressione rispetto al campione iniziale passa da 4,91 a 5,21 cm e soltanto la griglia fine produce un arrivo. Negli altri sette punti la soglia non è raggiunta.
- **Creste.** Fra i 13 punti con massimo a 60″ di almeno 5 cm, 10 superano il 10% di variazione assoluta relativa. Lo scarto assoluto maggiore è a Ekas (5,05 cm). La massima radice dello scarto quadratico medio delle serie raggiunge 6,48 cm ad Awang sud. I massimi di Labuhan Lombok e quello fine di Sekotong cadono a 4500 s. Non si può escludere un massimo successivo. Il 10% e i 60 s sono criteri di confronto interni al progetto. Non emerge convergenza uniforme.
- **Finestra.** Fino a 3595 s, ultimo campione comune del precedente confronto, le creste cambiano del +10,7% a Kuta e del −6,5% a Seger. Su 4500 s i valori diventano −0,02% e +10,7%. A Kuta due massimi molto simili (0,234516 e 0,234465 m) convivono con uno scarto RMS di 4,21 cm fra le serie.
- **Batimetria.** A parità di griglia 60″, passando a ETOPO 30″ la cresta di Kuta cresce di 3,014 cm. Raffinando anche la griglia, scende di 3,019 cm. I due effetti quasi si compensano in questa metrica. Sulle 24 sonde la mediana degli scarti RMS è 4,2 mm fra le due prove a 60″, 10,9 mm fra le due prove con ETOPO 30″ e 9,7 mm fra i due casi estremi. Sono scarti fra soluzioni, senza una serie strumentale locale indipendente per stimare l’errore reale. Vedi [riscontri ITIC, Gusman e BMKG](HISTORY.md).

## Metodo e qualità

| Chiave | Passo numerico | Rilievo | Inizializzazione | Output |
| --- | --- | --- | --- | --- |
| `base` | 60″, 840 × 660 | ETOPO 60″ | H77 additiva, tipo 1 | 24 sonde, fotogrammi ogni 45 s |
| `bathy` | 60″, 840 × 660 | ETOPO 30″ | Superficie libera, tipo 4 | 24 sonde, fotogrammi ogni 45 s |
| `fine` | 30″, 1680 × 1320 | ETOPO 30″ | Superficie libera, tipo 4 | 24 sonde più 96 controlli, fotogrammi iniziale e finale |

I tre casi riusano [H77](../README.md), lo stesso piano di [Gusman et al.](https://doi.org/10.1785/0120080324), [Okada](https://www.clawpack.org/okada.html), [GeoClaw 5.14.0](https://www.clawpack.org/geoclaw.html) e il dominio 111–125° E, 16–5° S. Il passo è circa 1,85 o 0,93 km. Il livello iniziale indisturbato è zero sul riferimento EGM2008 (EPSG:3855), quote in metri positive verso l’alto, longitudine e latitudine in gradi EPSG:4326. Profondità indisturbata positiva verso il basso, ricavata da h − η. Il fondale del solver è integrato sulla cella. Un campione del raster NOAA grezzo può differire. [NOAA NCEI ETOPO 2022](https://www.ncei.noaa.gov/products/etopo-global-relief-model) · [estratti, licenza, query e SHA-256](../data/sources.json)

La precedente prova a 30″ aveva quattro celle iniziali con tirante negativo, fino a −1,479 mm. Per le nuove prove con ETOPO 30″ uso la modalità nativa che calcola h = max(η − fondo, 0). Essa introduce a t=0 un sottile velo in una cella sopra lo zero nella prova intermedia e in due nella fine, al massimo 5,38 mm. Sono escluse dalle sonde. I valori a Kuta e Seger fino a 3595 s coincidono con le vecchie serie interpolate entro 1 µm. Il confronto fra prove include la gestione dell’interfaccia bagnato/asciutto, la discretizzazione della sorgente e il passo temporale adattivo. Non isola perfettamente un singolo parametro.

Ogni posizione è fissata al centro di una cella del replay. A 30″ si trova fra quattro centri. Le quattro sonde aggiuntive per posizione confermano l’interpolazione bilineare, con scarto massimo 7,8 × 10⁻⁸ m. Il minimo tirante su tutto il supporto campionato è 17,081 m. Una cella di Awang originale ha fondo a +3,60 m sulla griglia fine. Per questo il confronto usa **Awang sud**, spostata di una cella 60″ a sud a longitudine invariata. Le tre sonde del replay originale restano immutate.

Le sonde GeoClaw registrano a ogni passo. Interpolo linearmente a 5 s su [0, 4500], 901 campioni, completando l’ultimo intervallo con il campo finale nelle stesse celle. Le quote di superficie sono assolute rispetto allo zero del modello. Per l’arrivo occorrono sette campioni consecutivi di η(t) − η(0) con lo stesso segno e modulo ≥5 cm. Il primo e l’ultimo distano 30 s. Le serie in JSON sono arrotondate a 10⁻⁶ m per riprodurre i calcoli, senza implicare tale precisione fisica. Il replay a 45 s quantizza η a 5 mm. La differenza massima fra le 24 sonde di base e i 101 fotogrammi è 2,499 mm. Il codice −32768 segnala celle escluse, mai uno zero.

## Riproduzione dalla radice

Con l’ambiente e il binario già preparati si lavora offline. Se mancano, seguire prima [le istruzioni di installazione](../README.md) fino a `science/prepare.py`. Calcolo e confronto non modificano i dati H77.

```sh
science/.venv/bin/python science/coast/experiment.py --threads 6
science/.venv/bin/python science/coast/compare.py
science/.venv/bin/python -m unittest discover -s science/coast -v
node --import tsx --test tests/coast-*.test.ts
python3 science/coast/check_browser.py
```

I primi due comandi rigenerano i dati. Si può ricalcolare un caso solo aggiungendo `fine`, `base` o `bathy` al primo comando. Per esportare in una cartella di controllo usare `compare.py --out .cache/c-repeat`. Il test Node verifica gli asset distribuiti senza solver. I test Python sulle cache scientifiche si attivano quando esistono gli output corrispondenti. L’ultimo comando richiede Chrome, Playwright e il server su 5173. Verifica otto picchi di quattro settori, tempo e valore sul grafico.

Sul Mac condiviso i tre calcoli sequenziali hanno richiesto 599 s complessivi con 6 thread e picco RSS di 549 MB. La conversione ha richiesto 1,72 s e 292 MB. Restano circa 380 MiB di intermedi in `.cache/c-geoclaw`. I fotogrammi intermedi delle due prove 60″ vengono rimossi dopo ciascuna integrazione. Il riepilogo e le serie occupano insieme circa 633 KiB. Una seconda esportazione ha prodotto file identici byte per byte.

## File pubblicati

[comparison.json](../../public/coast/comparison.json) contiene i riferimenti, i controlli del solver, il riepilogo per settore e i metadati per stazione. [series.json](../../public/coast/series.json) contiene un solo vettore temporale e tre serie per id. Le differenze principali sono `fine − base`. Le chiavi `bathyMinusBase` e `fineMinusBathy` indicano i due confronti intermedi. `crestChangeFraction` è nullo per un massimo di riferimento sotto 5 cm. `arrivalChangeS` e `sameArrivalSign` sono nulli se manca almeno un arrivo. Il [lettore TypeScript](../../src/coast/index.ts) unisce le due soluzioni principali e verifica il digest delle serie quando Web Crypto è disponibile.
