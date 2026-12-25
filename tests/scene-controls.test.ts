import test from 'node:test'
import assert from 'node:assert/strict'
import {waveAction} from '../src/sceneControls'
import {waveStart,waveEnd} from '../src/waveCamera'

test('La schermata iniziale e il volo libero propongono sempre Segui onda',()=>{
  for(const playing of [true,false]){
    for(const t of [0,waveStart,690,waveEnd,7200])
      assert.equal(waveAction(false,playing,t),'follow')
  }
})

test('Il comando distingue il riavvolgimento, la pausa e il passaggio alla camera libera',()=>{
  assert.equal(waveAction(true,true,waveStart-1),'follow')
  assert.equal(waveAction(true,false,waveStart),'follow')
  assert.equal(waveAction(true,true,waveStart),'release')
  assert.equal(waveAction(true,false,waveEnd-.01),'resume')
  assert.equal(waveAction(true,true,waveEnd-.01),'release')
})

test('Rivedi onda appare solo dopo il volo e scompare riavvolgendo',()=>{
  for(const playing of [true,false]){
    assert.equal(waveAction(true,playing,waveEnd),'replay')
    assert.equal(waveAction(true,playing,7200),'replay')
    assert.notEqual(waveAction(true,playing,690),'replay')
  }
})
