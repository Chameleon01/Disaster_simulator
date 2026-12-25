# Risposta delle strutture sul lungomare

La scena rappresenta 25 negozi immaginari investiti da un’onda sintetica di 60 s. Il solutore accoppiato ricava i carichi da profondità e velocità durante il calcolo idraulico. Quando un lotto supera il limite di spostamento plastico, attiva al primo campione utile da 0,25 s due varchi da 4,5 m, sul fronte e sul retro. Il campione che innesca il cedimento usa l’impronta ancora chiusa. Dopo l’apertura l’acqua può attraversare il lotto, cambiare i carichi sugli altri negozi e propagarsi nell’entroterra. Spalle e fianchi restano impermeabili. La zona di macerie usa un coefficiente di Manning fisso di 0,10. [Generatore del modello accoppiato](../validation/generate.py)

## Carico laterale

Il modello campiona nove punti lungo ciascuna impronta idraulica di 8,2 m. La profondità frontale si legge a 0,85 m dalla faccia lato mare e quella posteriore a 8,10 m dalla stessa faccia verso terra. La profondità e la velocità di approccio si leggono a 2,25 m verso mare. Il carico è espresso in N per metro di facciata. Il segno positivo indica una spinta verso terra, in direzione opposta all’asse locale z.

- **Battente**. Si integra la pressione idrostatica ρg(h − y) sulla parte bagnata di un primo piano alto 3 m, con g = 9,81 m/s². Per un’altezza bagnata w = min(h, 3 m), il risultato è ρgw(h − w/2), in N/m. Il contributo lato terra viene sottratto a quello lato mare.
- **Trascinamento**. Si usa ½ρC_d min(h, 3 m) u|u|, con u pari alla velocità verso terra, ρ = 1100 kg/m³ e coefficiente di trascinamento C_d = 2. È un adattamento istantaneo e con segno dell’equazione 6-5 di FEMA P-646, che stima una forza di progetto a partire dal massimo del flusso di quantità di moto per unità di larghezza. [FEMA P-646, § 6.5.4, eq. 6-5](https://www.govinfo.gov/content/pkg/GOVPUB-HS5_100-PURL-gpo59659/pdf/GOVPUB-HS5_100-PURL-gpo59659.pdf#page=103)

Si calcola la media lungo la facciata per ciascun contributo e si conserva quello di modulo maggiore con il suo segno. Questa scelta evita di contare due volte la stessa spinta nella stima basata su un flusso già riflesso dalle impronte. Il risultato viene moltiplicato per la frazione piena ipotizzata della facciata. Il modello usa la sola componente perpendicolare al litorale.

## Risposta e criterio di cedimento

Ciascun negozio ha un solo grado di libertà orizzontale. Il modello usa una massa per metro di facciata, uno smorzamento del 5% riferito al caso elastico e una legge di richiamo elastica–perfettamente plastica. La rigidezza iniziale è il rapporto fra la resistenza nominale e lo spostamento di snervamento nominale. Le tre varianti moltiplicano la soglia di snervamento per 0,75, 1 o 1,25 e mantengono la stessa rigidezza. Il cedimento inizia quando il modulo dello spostamento plastico interno raggiunge il limite in tabella. A quel punto il calcolo della risposta del lotto si ferma e il solutore programma l’apertura dei suoi varchi. Ogni fattore di resistenza richiede un proprio ricalcolo idraulico accoppiato.

| Negozio | Tipologia ipotizzata | Massa lineare (kg/m) | Resistenza nominale (kN/m) | Frazione piena | Spostamento di snervamento nominale (mm) | Limite dello spostamento plastico (mm) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Warung Segara | Legno | 1.950 | 14 | 0,56 | 25 | 114 |
| Kopi Bukit | Telaio rinforzato | 6.500 | 52 | 0,72 | 18 | 96 |
| Selatan Surf | Legno leggero | 1.570 | 11 | 0,49 | 26 | 108 |
| Pasar Kecil | Muratura semplice | 4.140 | 32 | 0,68 | 12 | 48 |
| Rumah Biru | Telaio rinforzato | 6.880 | 58 | 0,79 | 20 | 105 |

Come ordine di grandezza per i due negozi in legno si usa l’intervallo 9,7–17,6 kN/m associato a danni gravi in abitazioni lignee in Giappone. I valori di 11 e 14 kN/m sono assunzioni del modello. Le altre resistenze, le masse, le frazioni piene, gli spostamenti di snervamento, lo smorzamento e i limiti plastici sono scelte illustrative. [Suppasri et al. (2019), § 3.2](https://nhess.copernicus.org/articles/19/1807/2019/)

## Replay accoppiato distribuito

Il caso nominale da 2,4 m dà 14 cedimenti, tra 26,29 e 28,74 s. I varchi diventano attivi tra 26,50 e 28,75 s. Il picco di profondità al centro della strada è 2,641 m e l’estensione massima a 5 cm è 125,5 m dalla battigia iniziale. Le varianti accoppiate da 2,4 m con fattori 0,75 e 1,25 producono rispettivamente 15 e 11 cedimenti. [Riepilogo nominale](../../public/street/coupled/summary.json) · [Verifica idraulica dei varchi](../validation/COUPLED.md)

Il file `summary.json` registra in `coupling` il fattore di resistenza e gli istanti di cedimento (`onsets`) e apertura (`openings`) dei 25 lotti. Un valore `null` indica assenza dell’evento. Il campo di velocità copre 139 righe da z = −18 a 120 m.

## Riferimento storico e analisi a campo fisso

I file originali in `public/street/` conservano il replay a barriera fissa da 2,4 m per i test di regressione. L’idraulica storica mantiene le impronte rigide anche dopo gli istanti di cedimento calcolati a posteriori. Il campo di velocità copre 129 righe da z = −8 a 120 m. Le tre resistenze in tabella riutilizzano tutte lo stesso campo idraulico.

I picchi assoluti di carico sui 25 negozi variano da 23,69 a 51,93 kN/m. Con il passo strutturale ordinario di 0,25/30 s, il numero di superamenti del limite plastico dipende dalla resistenza ipotizzata.

| Fattore di resistenza | Superamenti su 25 | Primo e ultimo superamento (s) |
| --- | ---: | ---: |
| 0,75 | 17 | 26,18–30,54 |
| 1,00 | 14 | 26,29–28,70 |
| 1,25 | 13 | 26,45–29,28 |

Si è ripetuto il calcolo storico con 60 e 120 sottopassi per campione, interpolando linearmente gli stessi carichi campionati ogni 0,25 s. Tutti i 75 casi mantengono lo stesso esito e la stessa direzione di cedimento quando presente. Fra 30 e 120 sottopassi, lo scarto massimo è 6,25 ms sull’istante di superamento del limite, 10,42 ms sull’inizio dello snervamento e 7,44 mm sullo spostamento campionato. Fra 60 e 120 sottopassi, lo scarto massimo sull’istante di superamento è 2,08 ms. Questi confronti misurano la sensibilità all’integrazione strutturale a parità di replay.

## Riproduzione del confronto

Dalla radice del progetto, eseguire il confronto dei due replay distribuiti e i test sui campionamenti e sugli eventi strutturali.

```sh
node --import tsx scripts/compare_damage.ts
node --import tsx --test tests/response.test.ts tests/coupled.test.ts
```

Si possono passare altre cartelle contenenti `summary.json`, `bore.i16.gz` e `flow.i16.gz`. Lo script verifica gli indicatori idraulici del riepilogo e confronta gli eventi registrati dal solutore con la risposta ricalcolata al fattore usato nel replay. La tabella dei replay accoppiati riporta un solo fattore per corsa. La tabella storica riporta le tre risposte a campo fisso.

```sh
printf '%s\n' '{"amplitude":2.4,"resistance":0.75}' | science/.venv/bin/python street/validation/generate.py .cache/kuta-resistenza-075
node --import tsx scripts/compare_damage.ts .cache/kuta-resistenza-075
```

Il modello rappresenta un meccanismo laterale semplificato. Restano fuori dal calcolo il ribaltamento, il galleggiamento, lo scalzamento, gli impatti dei detriti e le rotture locali. I risultati descrivono uno scenario didattico ipotetico e non costituiscono stime dei danni o indicazioni per la sicurezza degli edifici di Kuta.
