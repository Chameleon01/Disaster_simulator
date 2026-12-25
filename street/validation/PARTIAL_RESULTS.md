# Effetto idraulico di 14 aperture parziali prescritte

Davanti alle facciate coinvolte, il picco di profondità cala di **0,292 m** come mediana delle differenze per sonda. In singoli fotogrammi il calo raggiunge **1,150 m** e la velocità aumenta fino a **3,763 m/s**, in punti e istanti diversi. Sul retro la variazione di profondità di maggiore entità è **−0,027 m**. L’estensione mediana a 5 cm passa da **95,5 a 95,0 m**.

## Configurazione

Il [caso con aperture](partial.py) usa lo stesso impulso sintetico principale di 2,4 m, la stessa griglia da 0,5 m e lo stesso passo da 0,01 s del [caso distribuito](../../public/street/manifest.json). I [tempi prescritti](onsets.json) provengono dallo scenario strutturale con capacità nominale, calcolato sul campo con impronte fisse. L’apertura cade sul primo passo di integrazione uguale o successivo al tempo assegnato. I 14 interventi scattano fra 26,30 e 28,70 s. Gli altri 11 negozi restano impermeabili.

Per ciascun intervento si apre un varco frontale di 1,50 m, con 0,30 m di soglia rialzata a rappresentare le macerie. Le spalle della facciata, i lati e il retro restano impermeabili. Nei 14 negozi si attivano complessivamente 42 celle di soglia e 2.595 celle interne. Le celle appena aperte partono asciutte e con quantità di moto nulla. La scabrezza di Manning resta 0,024. Le profondità e le velocità campionate sono identiche al caso distribuito nei primi 106 fotogrammi, fino a 26,25 s incluso.

Il collegamento tra i modelli procede in un solo verso. La risposta strutturale prescrive gli istanti e il solutore idraulico calcola i flussi attraverso le soglie, che consentono ingresso e uscita. Per aggiornare gli istanti e la geometria in base alla nuova piena servirebbe un accoppiamento tra i due modelli. Aperture, quote delle soglie e pareti residue sono geometrie ipotetiche costanti dopo l’attivazione. La prova misura la sensibilità a queste ipotesi sul litorale sintetico. Una verifica del cedimento reale richiederebbe dati indipendenti sui flussi e sugli edifici.

## Misure esterne

I campioni sono al centro delle celle e distano 0,25 s nel tempo. Si confrontano solo celle fluide in entrambi i casi. Il fronte usa un punto davanti a ciascuno dei 14 varchi, a z = −8 o −7 m. La strada usa i 257 punti a 1 m sulla riga z = 0 m. I vicoli usano le celle più vicine all’asse degli spazi tra negozi contigui, sulla riga z = −12 m, a fianco delle impronte coinvolte. Le sonde sul retro usano la stessa x delle sonde davanti alla facciata e z = −17 m.

La profondità h è sopra il terreno locale. La velocità è il modulo orizzontale mediato sulla profondità. Per i picchi di velocità si richiedono almeno 5 cm d’acqua in ciascun caso. Per le differenze simultanee si richiede che entrambi i casi superino la soglia nello stesso fotogramma. Il campo di velocità ha passo di 1 m, dalla riga z = −8 m verso mare. Vicoli e retro hanno misure di profondità.

| Gruppo | Punti | Max h fisso → parziale (m) | Δ mediana dei picchi h (m) | Δh simultanea di maggior modulo (m) | Δ velocità simultanea di maggior modulo (m/s) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Davanti alle facciate | 14 | 3,823 → 3,355 | −0,292 | −1,150 a 28,25 s | +3,763 a 27,50 s |
| Asse strada intero | 257 | 3,453 → 3,318 | −0,157 | −1,117 a 32,25 s | +2,760 a 32,25 s |
| Centro strada (0, 0) | 1 | 2,953 → 2,830 | −0,123 | −0,281 a 31,00 s | +0,620 a 31,00 s |
| Vicoli | 19 | 1,817 → 1,767 | −0,038 | −0,100 a 30,00 s | — |
| Retro | 14 | 0,770 → 0,761 | −0,008 | −0,027 a 52,25 s | — |

Davanti alla facciata a x = 122 m, z = −8 m, a 28,25 s h passa da 3,043 a 1,893 m. Davanti alla facciata a x = 20 m, z = −8 m, a 27,50 s la velocità passa da 1,051 a 4,814 m/s. In tutte le 14 sonde davanti alle facciate, la maggiore differenza di profondità vale un calo e cade tra 0,14 e 0,75 s dopo l’apertura del varco davanti alla sonda.

Le maggiori differenze simultanee sull’intero asse stradale si osservano sul bordo laterale riflettente a x = 128 m. Al centro della strada i due picchi di profondità cadono entrambi a 31,50 s. Per tutto l’asse strada il picco di velocità nei 60 s è 8,440 m/s in entrambi i casi. Al centro resta 7,434 m/s a 26,25 s, prima della prima apertura. Davanti alle facciate il massimo di gruppo è 6,465 m/s in entrambi i casi, pur con variazioni a parità di luogo e istante.

L’arrivo a 5 cm coincide alla risoluzione temporale di 0,25 s su tutte le sonde di fronte, strada e vicoli. Al centro della strada si registra a 25,75 s. Sul retro l’arrivo slitta di un fotogramma, 0,25 s, in quattro sonde su 14. Le altre dieci mantengono lo stesso tempo. Entrambi i massimi del gruppo sul retro cadono al termine del replay, a 60 s.

## Estensione raggiunta

Per ciascuno dei 513 transetti si usa la stessa battigia, ovvero il centro della prima cella inizialmente bagnata procedendo da terra verso mare. L’estensione misura la distanza dalla battigia alla cella comune più interna che raggiunge almeno 5 cm d’acqua in un qualunque fotogramma.

| Misura | Impronte fisse | Aperture parziali |
| --- | ---: | ---: |
| Estensione mediana | 95,5 m | 95,0 m |
| Estensione massima | 108,0 m | 107,0 m |
| Area inizialmente asciutta raggiunta su celle comuni | 23.248,00 m² | 23.044,75 m² |
| Transetti con almeno 5 cm al bordo terrestre | 0/513 | 0/513 |

L’estensione si riduce fino a 1,5 m in 496 transetti e resta uguale negli altri 17. La differenza mediana accoppiata è −1,0 m. Il confronto di area esclude gli interni aperti nella variante.

## Riproduzione

Esegui dalla radice con Python 3.11 o successivo, NumPy e un compilatore C++17 su una macchina little-endian.

```sh
python3 street/validation/partial.py
python3 street/validation/compare_partial.py > .cache/b-partial/compare-results.json
cmp street/validation/partial-results.json .cache/b-partial/compare-results.json
```

I due binari nativi pesano rispettivamente 113.469.444 e 31.959.492 byte e restano nella cache della prova. Il [riepilogo JSON](partial-results.json) contiene le impronte dei binari, gli estremi con coordinate e tempi e le misure per singola facciata. La scena usa i campi distribuiti con impronte fisse.
