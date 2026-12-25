# Aperture parziali nelle impronte dei negozi

Questo controfattuale riusa il [solutore locale](../bore.cpp) a 513 × 457 celle da 0,5 m, con passo di 0,01 s e lo stesso impulso marino da 2,4 m. I 25 negozi sono quelli della scena immaginaria. Le attivazioni usano lo [snapshot dei tempi](onsets.json) ricavato dal caso centrale di [risposta strutturale](../../src/structures/response.ts), calcolato a partire dal flusso con impronte impermeabili. I 14 tempi finiti ricadono tra 26,29 e 28,70 s. Il calcolo idraulico attiva la prima apertura a 26,30 s, usando per ciascun evento il primo passo di 0,01 s al tempo previsto o successivo.

Ogni attivazione apre tre celle centrali della fila di facciata, per un varco di 1,50 m. Una soglia rialzata di 0,30 m rispetto al piano locale rappresenta l’ingombro residuo delle macerie, con la scabrezza del fondo già usata dal solutore. Le spalle della facciata, le pareti laterali e il retro delimitano il vano. La soglia è presente nel piano delle quote dall’inizio e occupa celle solide fino all’apertura. A quell’istante il vano e la soglia diventano celle fluide inizialmente asciutte, con quantità di moto nulla. L’acqua entra e può uscire dal varco tramite il flusso numerico delle acque basse.

## Riproduzione e dati

Dalla radice del progetto, eseguire il comando con Python 3 e un compilatore C++17 su una macchina little-endian.

```sh
python3 street/validation/partial.py
```

I risultati verificati sono in `.cache/b-partial/`. Il formato binario è quello della scena, con passo di registrazione 0,25 s e 241 fotogrammi.

| File | Contenuto |
| --- | --- |
| `bore.bin` | 113.469.444 byte. Quota del fondo, seguita dai piani di profondità, in millimetri. L’origine della griglia è (−128, −108) m. |
| `flow.bin` | 31.959.492 byte. Coppie vx e vz in cm/s, su 257 × 129 punti a 1 m nella fascia z da −8 a 120 m. |
| `metadata.json` | Tempi richiesti e applicati, geometria dei vani e dei varchi, conteggi delle celle rimaste solide, formato dei dati e verifiche di bilancio. |

Gli indici di colonna e riga nei metadati partono da zero e includono gli estremi indicati. Corrispondono a x = −128 + 0,5 × colonna e z = −108 + 0,5 × riga, in metri. Le coordinate x e z in ciascun evento identificano il centro della facciata nella scena. I file di lavoro della replica riportano anche le serie di bilancio e la geometria in CSV.

## Verifiche

I primi 106 fotogrammi di profondità e velocità, fino a 26,25 s, coincidono byte per byte con il caso distribuito. Nel piano delle quote cambiano soltanto le 42 celle di soglia, di +300 mm ciascuna. La replica verifica profondità e quantità di moto nulle in tutte le celle immediatamente prima dell’attivazione e rileva zero volume interno nei fotogrammi precedenti il primo evento.

| Grandezza | Risultato |
| --- | ---: |
| Volume interno combinato, massimo campionato | 998,04 m³ a 38,75 s |
| Volume interno combinato a 60 s | 546,67 m³ |
| Ingresso netto al bordo marino nei 60 s | 4.945,44 m³ |
| Scarto massimo fra variazione del volume totale e flusso netto al bordo marino | 2,18 × 10⁻¹¹ m³ |
| Scarto massimo fra volume del singolo vano e flusso netto dalla sua porta | 2,13 × 10⁻¹⁴ m³ |
| Volume aggiunto da correzioni di profondità negative | 0 m³ |

## Interpretazione

Il test isola la risposta idraulica a un gruppo di aperture con tempi e geometria prescritti. Il flusso ricalcolato entra negli edifici e può modificare i campi circostanti. I tempi di attivazione derivano dal calcolo a impronte impermeabili e sono dati d’ingresso anche per gli eventi successivi. Dimensioni dei varchi e soglia sono ipotesi illustrative per una scena sintetica. Per stimare crolli e interazione fra struttura e flusso servirebbero dati degli edifici e un modello accoppiato.
