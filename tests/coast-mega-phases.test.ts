import test from 'node:test'
import assert from 'node:assert/strict'
import phases from '../src/coast/megaPhases.json'
import {megaPhases,megaDuration,megaStart,megaSource} from '../src/coast/mega'

test('MEGA phase lookup uses the nearest replay site and only returns simulation times',()=>{
  assert.equal(megaDuration,7200)
  assert.equal(megaStart,0)
  assert.equal(megaSource.magnitude,9.3)
  for(const [name,site] of Object.entries(phases.sites)){
    assert.deepEqual(megaPhases(site.lon,site.lat),{
      drawdown:site.drawdown,arrival:site.arrival,retreat:site.retreat,
    },name)
    for(const t of [site.drawdown,site.arrival,site.retreat])
      assert.ok(t===null||(Number.isInteger(t)&&t>=0&&t<=phases.durationS),`${name}: invalid phase ${t}`)
  }
  assert.deepEqual(megaPhases(Number.NaN,-8.8),{drawdown:null,arrival:null,retreat:null})
})
