# Verifica della variante da 5 m

La prova modifica soltanto l’ampiezza dell’impulso principale. Mantiene la larghezza gaussiana di 5,3 s, il ritiro di 1 m e la direzione aggiuntiva di 0°. La copia strumentata usa la griglia nativa da 0,5 m per 60 s con passo di 0,01 s. Le impronte SHA-256 dei due binari coincidono con quelle degli archivi generati per lo stesso caso, dopo decompressione.

```sh
python3 -B street/validation/strong_balance.py --reference .cache/b-cases/5-standard
```

Il bilancio usa le profondità in doppia precisione e il flusso numerico per ogni faccia. Ingressi e uscite al bordo marino misurano rispettivamente 122.662,344762 e 112.526,694908 m³. Il netto entrante e l’incremento di volume coincidono a **10.135,649854 m³**. Il residuo cumulativo massimo è **2,91 × 10⁻¹¹ m³**, con residuo finale nullo in doppia precisione. Il volume transitato attraverso le pareti esterne e quelle delle impronte è zero. Il limite superiore CFL bidimensionale calcolato dalle velocità sulle facce è 0,699980. [Definizione delle misure](BALANCE.md)

Al bordo marino, il massimo di |vₙ|/√(gh) è **0,459243** nella cella interna e **0,458915** nello stato fantasma. Tutti i 3.078.000 campioni per ciascuno stato restano subcritici.

| Picco di profondità, su tutti i passi | Profondità | x | z | Tempo |
| --- | ---: | ---: | ---: | ---: |
| Intero dominio, al bordo marino | 13,520753 m | 122 m | 120 m | 17,77 s |
| Settore z ≤ 0 m | 9,865516 m | 98 m | −8 m | 25,98 s |

Sui fotogrammi salvati ogni 0,25 s il fronte supera la soglia di 5 cm al bordo terrestre riflettente a partire da 36,5 s e lo raggiunge in tutti i 513 transetti durante la prova. Il dominio tronca quindi l’estensione verso terra. Bilancio e regime al bordo descrivono la replica numerica con terreno e onda sintetici. La validazione rispetto all’evento del 1977 richiederebbe dati e verifiche distinti.
