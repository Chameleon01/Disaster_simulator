import assert from 'node:assert/strict'
import test from 'node:test'
import { compute } from '../src/simulations.ts'

const id = 'a'.repeat(64)
const api = '/api/simulations'

test('start returns the cached job ID without another request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL, options?: RequestInit) => {
    assert.equal(url, api)
    assert.equal(options?.method, 'POST')
    assert.equal(options?.cache, 'no-store')
    assert.deepEqual(JSON.parse(String(options?.body)), { kind: 'street', params: { amplitude: 2.4 } })
    return Response.json({ id, state: 'ready', baseUrl: '/ignored/' })
  })
  assert.equal(await compute('street', { amplitude: 2.4 }, () => {}), id)
  assert.equal(fetch.mock.callCount(), 1)
})

test('queued and running jobs report status and retry a temporary polling error', async t => {
  const states = ['queued', 'running', 'network', 'ready']
  const status: string[] = []
  const fetch = t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL, options?: RequestInit) => {
    const state = states.shift()
    if (state === 'queued') {
      assert.equal(url, api)
      assert.equal(options?.method, 'POST')
      return Response.json({ id, state }, { status: 202 })
    }
    assert.equal(url, `${api}/${id}`)
    assert.equal(options?.method ?? 'GET', 'GET')
    if (state === 'network') throw new TypeError('Failed to fetch')
    return Response.json({ id, state })
  })
  assert.equal(await compute('ocean', { mode: 'slip' }, value => status.push(value)), id)
  assert.equal(fetch.mock.callCount(), 4)
  assert.deepEqual(status, ['Invio richiesta…', 'In coda…', 'Calcolo… 0 s', 'Collegamento interrotto. Nuovo tentativo…'])
})

test('static and loopback-only servers return actionable Italian messages', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('<!doctype html>'))
  await assert.rejects(compute('street', {}, () => {}), /Apri Strata dal server locale/)
  fetch.mock.mockImplementation(async () => Response.json({ error: 'Loopback access only' }, { status: 403 }))
  await assert.rejects(compute('street', {}, () => {}), /solo da Strata in locale/)
})

test('capacity errors and missing network service have distinct messages', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ id, state: 'failed', error: 'Simulation cache is full.' }))
  await assert.rejects(compute('street', {}, () => {}), /spazio riservato.*esaurito/)
  fetch.mock.mockImplementation(async () => Response.json({}, { status: 429 }))
  await assert.rejects(compute('street', {}, () => {}), /coda di calcolo è piena/)
  fetch.mock.mockImplementation(async () => { throw new TypeError('Failed to fetch') })
  await assert.rejects(compute('street', {}, () => {}), /Collegamento con il server locale interrotto/)
})

test('invalid job identity is rejected before the client can poll it', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ id: '../summary.json', state: 'queued' }))
  await assert.rejects(compute('ocean', {}, () => {}), /stato della simulazione non valido/)
  assert.equal(fetch.mock.callCount(), 1)
})
