# Sensibilità dell’allagamento alle impronte dei negozi

Nel caso sintetico da 2,4 m, rimuovere dall’inizio le 6.020 celle delle impronte riduce il picco di profondità al centro della strada da **2,953 a 1,042 m**. Davanti al negozio centrale il picco scende da **3,081 a 1,014 m** mentre la velocità massima sale da **3,144 a 6,936 m/s**. Dietro quel negozio l’acqua arriva **7,75 s prima** e il picco di profondità sale da **0,695 a 0,933 m**.

## Metodo

Il caso con impronte fisse usa direttamente i campi di profondità e velocità pubblicati. Il caso aperto esegue una copia temporanea di [bore.cpp](../bore.cpp) con tutte le celle fluide da t = 0. Entrambi usano lo stesso rilievo sintetico, la stessa onda prescritta al bordo marino, gli stessi bordi esterni, lo stesso attrito e la stessa griglia da 0,5 m (513 × 457 celle). Il passo di integrazione è di 0,01 s e le misure usano i fotogrammi da 0 a 60 s a intervalli di 0,25 s.

Il confronto usa solo celle aperte in entrambi i casi. Le sonde usano i centri di cella, con z crescente verso il mare. L’arrivo è il primo campione con profondità di almeno 5 cm. Le velocità sono i moduli delle componenti orizzontali mediate sulla profondità e vengono confrontate solo su campioni con almeno 5 cm d’acqua in ciascun caso. Il campo di velocità salvato ha passo di 1 m e copre z ≥ −8 m.

## Sonde

Ogni coppia indica il risultato con impronte fisse seguito da quello con le impronte assenti dall’inizio. I tempi dei picchi si riferiscono al primo campione che raggiunge il massimo.

| Sonda (x, z) in metri | Arrivo a 5 cm (s) | Picco profondità (m) | Tempo del picco (s) | Picco velocità (m/s) | Tempo del picco velocità (s) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Centro strada (0, 0) | 25,75 → 25,75 | 2,953 → 1,042 | 31,50 → 33,00 | 7,434 → 7,434 | 26,25 → 26,25 |
| Davanti al negozio (0, −8) | 26,75 → 26,75 | 3,081 → 1,014 | 30,00 → 33,00 | 3,144 → 6,936 | 26,75 → 27,25 |
| Imbocco del vicolo (5, −8) | 27,00 → 27,00 | 2,526 → 0,886 | 29,00 → 34,25 | 6,223 → 6,928 | 27,00 → 27,50 |
| Nel vicolo (5, −12) | 27,50 → 27,50 | 1,458 → 0,881 | 31,50 → 34,00 | — | — |
| Dietro al negozio (0, −17) | 35,75 → 28,00 | 0,695 → 0,933 | 59,50 → 33,25 | — | — |
| Dietro al vicolo (5, −17) | 28,25 → 28,25 | 0,692 → 0,873 | 59,25 → 34,00 | — | — |
| Più all’interno (0, −25) | 30,50 → 29,25 | 0,642 → 0,876 | 60,00 → 33,75 | — | — |

Davanti al negozio, la componente verso terra al picco di velocità passa da 3,08 a 6,88 m/s. Dietro la fila i picchi del caso con impronte cadono vicino al termine dei 60 s campionati.

## Profili lungo costa

Per ogni cella del profilo si prende il picco nei 60 s. La tabella riporta la mediana delle differenze cella per cella (aperto meno fisso) e il massimo tra i picchi per ciascun caso.

| Profilo | Celle comuni | Δ mediana profondità (m) | Max profondità fisso → aperto (m) | Δ mediana velocità (m/s) | Max velocità fisso → aperto (m/s) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Carreggiata, z = 0 | 257 | −1,739 | 3,453 → 1,412 | 0 | 8,440 → 8,440 |
| Davanti alle facciate, z = −8 | 130 | −2,337 | 4,001 → 1,200 | +4,210 | 3,680 → 8,150 |
| Vicoli, z = −12 | 95 | −0,673 | 1,817 → 1,151 | — | — |
| Dietro i negozi, z = −17 | 411 | +0,193 | 0,770 → 1,111 | — | — |

Il profilo davanti alle facciate seleziona i punti fluidi con una cella di impronta adiacente dal lato terra, a z = −8,5 m. Nei vicoli si usano le celle aperte tra la prima e l’ultima impronta sulla riga z = −12 m. Il profilo dietro i negozi usa le stesse ascisse delle celle che appartengono a un’impronta sulla riga z = −12 m.

## Estensione a 5 cm

Per ciascuno dei 513 transetti la battigia comune è il centro della prima cella inizialmente bagnata, procedendo da terra al mare. L’estensione arriva alla cella comune più interna che raggiunge la soglia in almeno un fotogramma.

| Misura | Impronte fisse | Senza impronte dall’inizio |
| --- | ---: | ---: |
| Estensione mediana | 95,5 m | 140,0 m |
| Estensione massima nel dominio | 108,0 m | 145,5 m |
| Transetti con almeno 5 cm al bordo terrestre | 0/513 | 380/513 |
| Area inizialmente asciutta raggiunta, su celle comuni | 23.248 m² | 34.448 m² |

L’estensione cresce in tutti i transetti, da 35 a 47,5 m, con un aumento mediano accoppiato di 45 m. Nel caso aperto i primi 5 cm arrivano al bordo terrestre riflettente a 45,75 s. Le distanze descrivono l’acqua raggiunta dentro il dominio. L’estensione oltre il bordo resta indeterminata e la riflessione può influire sui risultati successivi.

## Riproduzione e limiti

Esegui dalla radice del progetto con Python 3, NumPy e un compilatore C++17 su una macchina little-endian.

```sh
mkdir -p .cache/b-obstacles
python3 street/validation/obstacles.py > .cache/b-obstacles/obstacles.json
```

Lo script compila ed esegue il caso aperto in una cartella temporanea, controlla che terreno e profondità iniziali coincidano con i dati pubblicati e verifica le tre metriche del caso fisso riportate nel [manifesto](../../public/street/manifest.json). La maschera originale usa la funzione `shop()` del solutore. Serve a escludere le celle occupate dal confronto. I file pubblicati restano gli input del confronto.

La prova quantifica la sensibilità a due geometrie costanti durante tutto l’esperimento. Simulare e validare un crollo dinamico richiederebbe una legge di cedimento, il cambiamento delle aperture e degli ostacoli nel tempo e dati indipendenti per verificare il flusso e il cedimento. Le misure qui restano riferite al litorale sintetico.
