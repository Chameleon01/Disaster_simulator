# H77 · ricostruzione oceanica di Sumba 1977

Il replay contiene 75 minuti di superficie marina simulata da GeoClaw 5.14.0, dal sisma del 19 agosto 1977. La finestra pubblicata copre 114–121° E e 13–7° S con 101 fotogrammi ogni 45 s. Le tre sonde sono virtuali. Il fondale ETOPO 2022 è moderno e ha un passo di 60″, circa 1,8 km. Le celle con profondità indisturbata pari o inferiore a 5 m e le celle asciutte sono escluse dal replay. L'esperimento descrive la propagazione regionale. La risalita, la penetrazione a terra e i danni a edifici richiedono rilievi e prove locali.

## Parametri

La ricostruzione adotta la sorgente finita di Gusman et al. (2009), pp. 2175–2177. L'angolo sud-est del bordo superficiale è 119,685° E, 11,278° S, a 1 km di profondità. Il piano misura 200 × 70 km, strike 270°, dip 45° verso nord, rake −70° e slip uniforme di 3 m. GeoClaw richiede l'angolo superficiale dal lato dello strike, qui il sud-ovest. Le coordinate del rettangolo rappresentano la sua proiezione orizzontale. Con 64 GPa il momento vale 2,688 × 10²¹ N·m, Mw 8,22. Con l'intervallo pubblicato di 60–68 GPa si ottiene 2,52–2,856 × 10²¹ N·m. Il catalogo NOAA 2092 riporta separatamente M 8,3 e l'epicentro 118,378° E, 11,164° S. L'orario UTC proviene dal catalogo USGS. [Gusman et al.](https://doi.org/10.1785/0120080324), [catalogo NOAA](https://www.ncei.noaa.gov/products/natural-hazards/tsunamis-earthquakes-volcanoes/tsunamis), [scheda USGS](https://earthquake.usgs.gov/earthquakes/eventpage/iscgem694739)

L'inizializzazione applica lo spostamento verticale istantaneo calcolato con Okada alla superficie marina, con quantità di moto iniziale nulla. Il fondo resta fisso durante la propagazione. La geometria calcolata riproduce la polarità pubblicata, con lobo negativo a nord e positivo a sud. L'esperimento usa un solo piano e trascura i tempi di rottura, lo spostamento orizzontale su pendenze e il filtraggio in profondità. [Okada in GeoClaw](https://www.clawpack.org/okada.html)

GeoClaw integra le equazioni di acque basse non lineari su sfera, con volumi finiti f-wave del secondo ordine e limitatore MC. Il dominio di calcolo è 111–125° E e 16–5° S, su 840 × 660 celle. Il livello del mare è fissato a 0 m rispetto a EGM2008. Si usano gravità 9,81 m/s², attrito di Manning 0,025 per profondità inferiori a 500 m, tolleranza asciutto 1 mm e bordi a estrapolazione. Il CFL massimo riportato è 0,75. Le quote in input sono campioni centrati ETOPO e GeoClaw integra il fondale su ciascuna cella. Il fondale mostrato è il valore di cella del solver, arrotondato al metro. [GeoClaw](https://www.clawpack.org/geoclaw.html), [NOAA ETOPO 2022](https://doi.org/10.25921/fd45-gt74)

## Sonde e confronto storico

L'arrivo è il primo campione in cui η si discosta di almeno 5 cm dalla propria quota iniziale e mantiene segno e soglia per almeno 30 s. I dati GeoClaw delle sonde sono interpolati a intervalli di 5 s. L'ultimo campione della pubblicazione usa la superficie della cella centrale nel fotogramma finale. Le quote riportate sono perturbazioni sopra o sotto il livello indisturbato.

| Sonda | Longitudine | Latitudine | Profondità indisturbata | Primo superamento | Cresta massima | Minimo |
| --- | ---: | ---: | ---: | --- | --- | --- |
| Kuta | 116,275000 | −8,941667 | 52,868 m | 28:30, negativa | +0,235 m a 69:10 | −0,289 m a 30:50 |
| Seger | 116,325000 | −8,941667 | 34,995 m | 25:15, positiva | +0,307 m a 44:45 | −0,336 m a 32:05 |
| Awang | 116,425000 | −8,925000 | 20,618 m | 24:00, positiva | +0,384 m a 45:10 | −0,457 m a 33:20 |

ITIC rilevò quote costiere di 4,3 m sul livello medio a Kuta, 5,5 m sul lato occidentale della baia e 4,3 m sulla moschea di Awang. Le testimonianze menzionano ritiro iniziale dell'acqua a Kuta e Awang. Al largo, il primo superamento alla sonda di Kuta è negativo. La sonda di Awang supera prima la soglia positiva e registra poi una depressione maggiore. Le stazioni, il riferimento verticale, l'epoca e la grandezza misurata differiscono dai rilevamenti a terra. Il confronto resta qualitativo. I tempi delle sonde sono tempi del modello e non indicazioni per l'evacuazione. [Rapporto ITIC 1977-12, pp. 7–8](https://tsunami.ioc.unesco.org/sites/default/files/medias/fichiers/2025/09/ITICreport77-12.pdf#page=7)

## Riproduzione

Servono Python 3.12, GNU Make e gfortran con supporto OpenMP. La preparazione iniziale scarica Clawpack 5.14.0 e verifica il suo SHA-256. Il fondale proviene dalle tre istantanee NetCDF incluse in `science/data/`, con richieste originali e hash in `sources.json`.

```sh
python3 -m venv science/.venv
science/.venv/bin/python -m pip install -r science/requirements.txt
science/.venv/bin/python science/prepare.py
science/.venv/bin/python science/h77_model.py
science/.venv/bin/python science/h77_model.py --work science/.cache/lake-at-rest --duration 120 --static
science/.venv/bin/python science/verify_wave_speed.py
science/.venv/bin/python science/h77_model.py --relief science/.cache/etopo30.nc --work science/.cache/h77-refined --duration 3600 --probe-only
science/.venv/bin/python science/h77_model.py --relief science/.cache/etopo60-wide.nc --work science/.cache/h77-wide --probe-only
science/.venv/bin/python science/h77_export.py --refined science/.cache/h77-refined --wide science/.cache/h77-wide --wave-speed science/.cache/wave-speed/verification.json
python3 science/verify_assets.py
science/.venv/bin/python science/test_relief.py
```

I comandi di calcolo riusano Clawpack e le istantanee già preparati, anche offline. `science/prepare.py --data-only` verifica e decomprime gli input locali con la sola libreria standard. `science/verify_assets.py` verifica hash, dimensioni, maschera e valori delle sonde negli asset già inclusi, senza rete né Clawpack.

Sull'Apple M3 Pro usato per la verifica, il caso principale su sei thread ha impiegato 48,1 s complessivi con un picco RSS di 223 MB. La conversione statica ha richiesto 2,0 s con un picco RSS di 141 MB. I file intermedi occupano circa 1 GB. I quattro asset HTTP occupano circa 2,94 MB complessivi e la sequenza η in memoria richiede 30,54 MB. La ripetizione locale ha prodotto i medesimi dati binari e valori delle sonde.

## Verifica

| Prova | Esito |
| --- | --- |
| Controllo input | Le quote sono finite e coprono il sottoinsieme completo. Il test che inietta una quota NoData −99999 blocca il fondale. |
| Posizione, momento e verso della faglia | L'angolo superficiale sud-est e il momento risultano coerenti con Gusman et al. I due lobi campione hanno la polarità attesa. |
| Lago fermo, 120 s e pareti chiuse | Deriva massima di η pari a 9,1 × 10⁻¹³ m, volume indistinguibile entro la precisione del test. |
| Impulso in acqua uniforme a 4.000 m | Velocità misurata 198,282 m/s, velocità √(gH) 198,091 m/s. Scarto relativo 0,096%. |
| Sonde contro fotogrammi | Tutte le sonde restano in acqua. Scarto massimo di 2,498 mm entro il mezzo passo di quantizzazione. |
| Dominio allargato a 109–127° E e 18–3° S | Arrivi invariati alle tre sonde e variazione della cresta inferiore a 0,4 mm nei 75 minuti. |
| Raffinamento da 60″ a 30″, prima ora | Arrivi a Kuta +15 s, Seger −10 s, Awang +5 s. Creste +10,7%, −6,5%, −21,6%. La soglia sperimentale del 10% per la cresta è superata a Kuta e Awang. I fondali a due risoluzioni cambiano anche la profondità effettiva delle sonde. |

## Formato dei file

`public/sim/h77.json` contiene geometrie, fonti, datum, tempi, discretizzazione, impostazioni, prove, limiti e SHA-256 dei payload. Le coordinate della griglia sono bordi esterni in EPSG:4326. I campioni sono centrati nelle celle, asse x da ovest a est, asse y da nord a sud. Il campo η è in ordine temporale con una matrice row-major per ogni istante. Le matrici binarie sono Int16 little-endian contenute in gzip. La quota si ottiene moltiplicando per 0,005 m per η e 1 m per il fondale. Il codice η −32768 indica una cella asciutta o esclusa, mentre 0 indica una superficie campionata a quota indisturbata. `h77-probes.json` contiene le serie delle tre boe virtuali in metri, con coordinate e indici di cella per il controllo sul replay.
