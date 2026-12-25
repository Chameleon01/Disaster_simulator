import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import test from 'node:test'
import { Mesh, type BufferGeometry } from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import {validateTile,type Entry as Tile,type Payload} from '../src/island/tiles'
import sites from '../src/island/sites.json'

const root = new URL('../public/island/', import.meta.url)
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const json = async <T>(url: URL) => JSON.parse(await readFile(url, 'utf8')) as T
const manifestUrl = new URL('manifest.json', root)

type SiteManifest = (typeof sites)[number] & {
  bounds: [number, number, number, number]; buildings: number; heightTags: number
  floorTags: number; inferred: number; details: number; groundSha256: string; tiles: Tile[]
}
type Manifest = { version: number; crs: string; axis: string; tileMicrodegrees: number; detailsSha256: string; elevationSha256: string; coastSha256: string; limits: string[]; sites: SiteManifest[] }

test('island tile payloads match manifest hashes, WGS84 windows, and counts', async () => {
  const manifest = await json<Manifest>(manifestUrl)
  assert.equal(manifest.version, 1)
  assert.equal(manifest.crs, 'EPSG:4326')
  assert.equal(manifest.axis, 'longitude, latitude')
  assert.equal(manifest.tileMicrodegrees, 6000)
  assert.deepEqual(manifest.sites.map(({ id }) => id), sites.map(({ id }) => id))
  assert.match(manifest.limits.join(' '), /stima/i)
  assert.match(manifest.limits.join(' '), /Nessun modello di danno o inondazione urbana/i)

  const terrain = new URL('../terrain/lombok/',root)
  assert.equal(sha256(await readFile(new URL('elevation.bin',terrain))),manifest.elevationSha256)
  assert.equal(sha256(await readFile(new URL('coast.webp',terrain))),manifest.coastSha256)
  const ids = new Set<number>()
  for (const [index, site] of manifest.sites.entries()) {
    const source = sites[index]!
    const bounds: [number, number, number, number] = [source.west, source.south,
      Number((source.west + source.cols * .006).toFixed(6)), Number((source.south + source.rows * .006).toFixed(6))]
    assert.deepEqual(site.bounds, bounds, `${site.id} WGS84 window`)
    assert.deepEqual([site.lon, site.lat, site.cols, site.rows], [source.lon, source.lat, source.cols, source.rows])
    assert.equal(site.buildings, site.heightTags + site.floorTags + site.inferred, `${site.id} height provenance totals`)
    assert.ok(site.heightTags >= 0 && site.floorTags >= 0 && site.inferred >= 0)
    assert.ok(site.details > 0)

    let houses = 0, details = 0
    const heightSources = [0, 0, 0]
    const tileKeys = new Set<string>()
    for (const tile of site.tiles) {
      assert.ok(tile.col >= 0 && tile.col < source.cols && tile.row >= 0 && tile.row < source.rows)
      const key = `${tile.col}-${tile.row}`
      assert.ok(!tileKeys.has(key), `${site.id} duplicate tile ${key}`)
      tileKeys.add(key)
      const compressed = await readFile(new URL(`${site.id}/${key}.json.gz`, root))
      const decoded = gunzipSync(compressed)
      assert.equal(sha256(decoded), tile.sha256Decoded, `${site.id}/${key} decoded hash`)
      const payload = JSON.parse(decoded.toString('utf8')) as Payload
      validateTile(payload,source,tile)
      assert.deepEqual([payload.version, payload.site, payload.col, payload.row], [1, site.id, tile.col, tile.row])
      assert.equal(payload.houses.length, tile.buildings)
      assert.equal(payload.details.length, tile.details)
      houses += payload.houses.length
      details += payload.details.length

      for (const house of payload.houses) {
        assert.ok(house.length >= 10 && house.length % 2 === 0, `${site.id}/${key} malformed footprint`)
        const [id, heightDm, sourceTag, roof, ...xy] = house
        assert.ok(Number.isSafeInteger(id) && id! > 0, 'OSM way ID')
        assert.ok(!ids.has(id!), `duplicate OSM building way ${id}`)
        ids.add(id!)
        assert.ok(Number.isInteger(heightDm) && heightDm! > 0 && heightDm! <= 1600)
        assert.ok([0, 1, 2].includes(sourceTag!))
        assert.ok(roof === 0 || roof === 1)
        heightSources[sourceTag!]++
        const xs = xy.filter((_, i) => i % 2 === 0), ys = xy.filter((_, i) => i % 2 === 1)
        // Whole footprints are assigned once, by mean vertex position.
        const meanIndex=(vs:number[],limit:number)=>Math.max(0,Math.min(limit-1,
          Math.floor(vs.reduce((n,x)=>n+x,0)/vs.length/6000)))
        assert.equal(meanIndex(xs,source.cols),tile.col)
        assert.equal(meanIndex(ys,source.rows),tile.row)
        assert.ok(xs.every(x => x >= -2000 && x <= source.cols * 6000 + 2000), `${site.id}/${key} site longitude`)
        assert.ok(ys.every(y => y >= -2000 && y <= source.rows * 6000 + 2000), `${site.id}/${key} site latitude`)
      }
      for (const [, ...line] of payload.roads) {
        for (let i=0;i<line.length;i+=2) {
          assert.ok(line[i]>=tile.col*6000 && line[i]<=(tile.col+1)*6000)
          assert.ok(line[i+1]>=tile.row*6000 && line[i+1]<=(tile.row+1)*6000)
        }
      }
      for (const detail of payload.details) {
        assert.equal(detail.length, 4)
        assert.ok(detail[0]! >= tile.col * 6000 && detail[0]! < (tile.col + 1) * 6000)
        assert.ok(detail[1]! >= tile.row * 6000 && detail[1]! < (tile.row + 1) * 6000)
        assert.ok([0, 1, 2].includes(detail[2]!))
      }
    }
    assert.equal(houses, site.buildings, `${site.id} building count`)
    assert.equal(details, site.details, `${site.id} detail count`)
    assert.deepEqual(heightSources, [site.inferred, site.floorTags, site.heightTags], `${site.id} height source counts`)
    assert.equal(sha256(await readFile(new URL(`${site.id}/ground.webp`, root))), site.groundSha256, `${site.id} ground hash`)
  }
  assert.equal(sha256(await readFile(new URL('details.glb', root))), manifest.detailsSha256, 'details GLB hash')
})

test('island details GLB contains the three coloured Three.js meshes', async () => {
  const file = await readFile(new URL('details.glb', root))
  const data = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)
  const gltf = await new Promise<GLTF>((resolve, reject) => new GLTFLoader().parse(data, '', resolve, reject))
  assert.equal(gltf.parser.json.asset?.version, '2.0')
  const expected = ['palm', 'canopy', 'lamp']
  const meshes = gltf.scene.children.filter((child): child is Mesh => child instanceof Mesh)
  assert.deepEqual(meshes.map(mesh => mesh.name).sort(), expected.slice().sort())
  for (const mesh of meshes) {
    const geometry = mesh.geometry as BufferGeometry
    assert.ok(geometry.getAttribute('position').count > 0, `${mesh.name} geometry`)
    assert.ok(geometry.getAttribute('color'), `${mesh.name} vertex colours`)
    assert.ok(mesh.material, `${mesh.name} material`)
  }
})
