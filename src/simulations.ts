export type RunKind = 'street' | 'ocean'

type Params = Record<string, string | number>
type JobState = 'queued' | 'running' | 'ready' | 'failed'
type Job = { id: string; state: JobState; error?: unknown }

const endpoint = '/api/simulations'
const maxWait = 10 * 60_000
const requestTimeout = 20_000
const pollDelay = 1000
const idPattern = /^[a-f0-9]{64}$/
const staticServer = 'Il servizio di calcolo non è disponibile su questo sito. Apri Strata dal server locale.'
const waitLimit = 'Attesa oltre 10 minuti. Riprova con gli stessi parametri per recuperare il risultato, se disponibile.'

class SimulationError extends Error {
  constructor(message: string, readonly temporary = false) {
    super(message)
  }
}

function messageForStatus(status: number, creating: boolean) {
  switch (status) {
    case 400: return 'Uno o più parametri della simulazione sono fuori intervallo.'
    case 403: return 'Il servizio di calcolo accetta richieste solo da Strata in locale.'
    case 404: return creating ? staticServer : 'Simulazione non trovata. Avvia di nuovo il calcolo.'
    case 405:
    case 501: return staticServer
    case 429: return 'La coda di calcolo è piena. Riprova tra poco.'
    case 503: return 'Il motore di simulazione non è disponibile al momento.'
    default: return 'Il servizio di calcolo non ha risposto correttamente. Riprova tra poco.'
  }
}

function messageForFailure(error: unknown) {
  if (error === 'At least 2 GiB of free disk space is required.') return 'Per avviare il calcolo servono almeno 2 GiB liberi sul disco.'
  if (error === 'Simulation cache is full.') return 'Lo spazio riservato ai risultati delle simulazioni è esaurito.'
  if (error === 'Simulation time limit reached.') return 'Il calcolo ha superato il limite di tempo del motore.'
  return 'Il motore non ha completato la simulazione. Riprova o modifica i parametri.'
}

function parseJob(payload: unknown, expectedId?: string): Job {
  if (!payload || typeof payload !== 'object') {
    throw new SimulationError('Il servizio ha restituito uno stato della simulazione non valido.')
  }
  const { id, state, error } = payload as Partial<Job>
  if (typeof id !== 'string' || !idPattern.test(id) || (expectedId !== undefined && id !== expectedId)
    || (state !== 'queued' && state !== 'running' && state !== 'ready' && state !== 'failed')) {
    throw new SimulationError('Il servizio ha restituito uno stato della simulazione non valido.')
  }
  return { id, state, error }
}

async function request(path: string, deadline: number, init?: RequestInit): Promise<unknown> {
  const remaining = deadline - performance.now()
  if (remaining <= 0) throw new SimulationError(waitLimit)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.min(requestTimeout, remaining))
  try {
    const response = await fetch(path, { ...init, signal: controller.signal, cache: 'no-store' })
    if (!response.ok) {
      throw new SimulationError(messageForStatus(response.status, path === endpoint),
        [408, 500, 502, 503, 504].includes(response.status))
    }
    if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
      throw new SimulationError(path === endpoint ? staticServer : 'Il server non ha restituito lo stato della simulazione.')
    }
    return await response.json()
  } catch (error) {
    if (error instanceof SimulationError) throw error
    if (performance.now() >= deadline) throw new SimulationError(waitLimit)
    if (controller.signal.aborted) throw new SimulationError('Il servizio di calcolo non risponde. Riprova tra poco.', true)
    if (error instanceof SyntaxError) throw new SimulationError('Il servizio ha restituito una risposta illeggibile.')
    throw new SimulationError('Collegamento con il server locale interrotto. Controlla che Strata sia ancora in esecuzione.', true)
  } finally {
    clearTimeout(timer)
  }
}

export async function compute(kind: RunKind, params: Params, status: (message: string) => void): Promise<string> {
  const deadline = performance.now() + maxWait
  status('Invio richiesta…')
  let job = parseJob(await request(endpoint, deadline, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, params }),
  }))
  const id = job.id
  let runningSince: number | undefined
  let failures = 0
  while (job.state !== 'ready') {
    if (job.state === 'failed') throw new SimulationError(messageForFailure(job.error))
    const now = performance.now()
    if (now >= deadline) throw new SimulationError(waitLimit)
    if (job.state === 'running') runningSince ??= now
    status(failures ? 'Collegamento interrotto. Nuovo tentativo…'
      : job.state === 'queued' ? 'In coda…'
        : `Calcolo… ${Math.floor((now - runningSince!) / 1000)} s`)
    await new Promise<void>(resolve => setTimeout(resolve, Math.min(pollDelay, deadline - now)))
    try {
      job = parseJob(await request(`${endpoint}/${id}`, deadline), id)
      failures = 0
    } catch (error) {
      if (!(error instanceof SimulationError) || !error.temporary || ++failures > 3) throw error
    }
  }
  return id
}
