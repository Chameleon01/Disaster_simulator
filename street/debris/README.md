# Detriti costieri

Tre modelli originali per il lungomare illustrativo di Strata. Le venature e le rotture del legno, le aperture della cassetta e le lacerazioni della lamiera sono modellate in Blender. Scolorimento, sporco e ossidazione usano colori per vertice. Il [GLB](../../public/street/debris.glb) pesa 586 KiB e si carica senza texture esterne o decoder aggiuntivi.

| Nodo glTF | Oggetto | Ingombro X × Y × Z (m) | Triangoli |
| --- | --- | --- | ---: |
| `debris_driftwood` | Legno levigato e scheggiato dal mare | 1,1548 × 0,1086 × 0,2018 | 4.132 |
| `debris_fish_crate` | Cassetta da pesca in plastica perforata | 0,5500 × 0,2500 × 0,3700 | 4.352 |
| `debris_roof_sheet` | Frammento di lamiera ondulata con vernice ossidata | 0,8744 × 0,0933 × 0,5456 | 5.600 |

Ogni nodo è una mesh radice con un solo materiale, trasformazione identità e origine al centro del suo ingombro. L'asse verticale è Y. Per posare una mesh orizzontale sul terreno, alza la sua origine di metà del suo ingombro verticale.

Per rigenerare il GLB con Blender 4.4.3 su macOS, esegui dalla radice del repository il comando seguente.

```sh
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 --python street/debris/build.py
```
