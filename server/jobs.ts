import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, rm, statfs, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { TLSSocket } from 'node:tls';
import type { Plugin } from 'vite';

const api = '/api/simulations';
const schemaVersion = 'simulation-jobs-1';
const byteLimit = 8 * 1024;
const outputLimit = 512 * 1024 * 1024;
const minimumFreeBytes = 2n * 1024n ** 3n;
const workerTimeoutMs = 330_000;
const workerGraceMs = 4000;
const queueLimit = 4;

type Kind = 'street' | 'ocean';
type Params = Record<string, number | string>;
type State = 'queued' | 'running' | 'ready' | 'failed';
type Job = { id: string; state: State; baseUrl: string; error?: string };
type NumberRule = readonly [minimum: number, maximum: number, fallback?: number];
type Rules = Record<string, NumberRule | ReadonlySet<string>>;
export type WorkerSpec = {
  executable: string;
  script: string;
  inputs?: readonly string[];
  optionalInputs?: readonly string[];
  assets: readonly string[];
  arguments: (dir: string, prefix: string) => string[];
  rules: Rules;
};
type Specs = Record<Kind, WorkerSpec>;

const available: Specs = {
  street: {
    executable: 'science/.venv/bin/python',
    script: 'street/validation/generate.py',
    inputs: ['street/bore.cpp'],
    optionalInputs: ['street/validation/response.hpp', 'street/validation/openings.hpp'],
    assets: ['bore.i16.gz', 'flow.i16.gz', 'summary.json'],
    arguments: dir => [dir],
    rules: { amplitude: [.5, 7, 2.4], duration: [3, 8, 5.3], drawdown: [0, 2, 1], direction: [-25, 25, 0], resistance: [.75, 1.25, 1] },
  },
  ocean: {
    executable: 'science/.venv/bin/python',
    script: 'science/coast/regional.py',
    inputs: ['science/coast/source.py', 'science/coast/export_regional.py', 'science/coast/experiment.py',
      'science/h77_model.py', 'science/h77_export.py', 'science/data/sources.json'],
    assets: ['manifest.json', 'eta.i16.gz', 'elevation.i16.gz', 'probes.json'],
    arguments: (dir, prefix) => ['--out', dir, '--url-prefix', prefix],
    rules: {
      longitude: [114, 121], latitude: [-13, -7], magnitude: [6, 9.3], lengthKm: [10, 500],
      widthKm: [5, 200], topDepthKm: [.5, 80], strikeDeg: [0, 360], dipDeg: [5, 90],
      rakeDeg: [-180, 180], slipM: [.01, 50], mode: new Set(['magnitude', 'slip']),
    },
  },
};

class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parse(value: unknown, specs: Specs): { kind: Kind; params: Params } {
  if (!object(value) || Object.keys(value).length !== 2 || !object(value.params)
      || (value.kind !== 'street' && value.kind !== 'ocean')) {
    throw new RequestError(400, 'Invalid simulation request');
  }
  const kind = value.kind;
  const rules = specs[kind].rules;
  const source = value.params;
  for (const field of Object.keys(source)) {
    if (!Object.hasOwn(rules, field)) throw new RequestError(400, 'Unsupported simulation parameter');
  }
  const params: Params = {};
  for (const field of Object.keys(rules).sort()) {
    const rule = rules[field];
    const input = source[field];
    if ('has' in rule) {
      if (typeof input !== 'string' || !rule.has(input)) throw new RequestError(400, `Invalid parameter: ${field}`);
      params[field] = input;
      continue;
    }
    const inactive = kind === 'ocean' && (field === 'slipM' && source.mode === 'magnitude'
      || field === 'magnitude' && source.mode === 'slip');
    if (inactive && !Object.hasOwn(source, field)) continue;
    const [low, high, fallback] = rule;
    const number = Object.hasOwn(source, field) ? input : fallback;
    if (typeof number !== 'number' || !Number.isFinite(number) || number < low || number > high) {
      throw new RequestError(400, `Invalid parameter: ${field}`);
    }
    if (kind === 'street' && field === 'resistance' && number !== .75 && number !== 1 && number !== 1.25) {
      throw new RequestError(400, `Invalid parameter: ${field}`);
    }
    if (!inactive) params[field] = number;
  }
  return { kind, params };
}

function checkLocal(req: IncomingMessage, creation: boolean) {
  const peer = req.socket.remoteAddress;
  const host = req.headers.host;
  if (!(peer === '::1' || peer === '127.0.0.1' || peer === '::ffff:127.0.0.1')
      || !host || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host)) {
    throw new RequestError(403, 'Loopback access only');
  }
  const scheme = (req.socket as TLSSocket).encrypted ? 'https' : 'http';
  let origin: string;
  try { origin = new URL(`${scheme}://${host}`).origin; }
  catch { throw new RequestError(403, 'Invalid request host'); }
  if (creation && req.headers.origin !== origin) throw new RequestError(403, 'Same-origin submission required');
}

function send(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(value));
}

function readJson(req: IncomingMessage): Promise<unknown> {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'JSON required');
  }
  if (Number(req.headers['content-length']) > byteLimit) throw new RequestError(413, 'Request too large');
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => stop(new RequestError(408, 'Request body timed out')), 5000);
    function clean() {
      clearTimeout(timer);
      req.off('data', receive).off('end', end).off('error', stop).off('aborted', stop);
    }
    function stop(error: unknown) { clean(); req.resume(); fail(error); }
    function receive(chunk: Buffer) {
      size += chunk.length;
      if (size > byteLimit) stop(new RequestError(413, 'Request too large'));
      else chunks.push(chunk);
    }
    function end() {
      clean();
      try { done(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { fail(new RequestError(400, 'Invalid JSON')); }
    }
    req.on('data', receive).once('end', end).once('error', stop).once('aborted', stop);
  });
}

async function ready(directory: string): Promise<Kind | undefined> {
  try {
    if (!(await lstat(directory)).isDirectory()) return undefined;
    const marker = join(directory, '.ready');
    const info = await lstat(marker);
    if (!info.isFile() || info.size > 8) return undefined;
    const kind = await readFile(marker, 'utf8');
    if (kind === 'street' || kind === 'ocean') return kind;
  } catch { /* Missing or incomplete jobs stay unpublished. */ }
  return undefined;
}

function runWorker(root: string, spec: WorkerSpec, dir: string, prefix: string, params: Params, timeoutMs: number) {
  return new Promise<void>((done, fail) => {
    const separate = process.platform !== 'win32';
    const child = spawn(resolve(root, spec.executable),
      [resolve(root, spec.script), ...spec.arguments(dir, prefix)], {
        cwd: root, shell: false, detached: separate, stdio: ['pipe', 'ignore', 'ignore'],
      });
    let timedOut = false;
    let closed = false;
    let escalation: ReturnType<typeof setTimeout> | undefined;
    function signalWorker(signal: NodeJS.Signals) {
      if (child.pid && separate) {
        try { process.kill(-child.pid, signal); return; } catch { /* The group may have exited. */ }
      }
      if (!closed) child.kill(signal);
    }
    function groupAlive() {
      if (!child.pid || !separate) return !closed;
      try { process.kill(-child.pid, 0); return true; }
      catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
    }
    const timer = setTimeout(() => {
      timedOut = true;
      signalWorker('SIGTERM');
      escalation = setTimeout(() => {
        escalation = undefined;
        signalWorker('SIGKILL');
        if (closed) fail(new Error('worker timed out'));
      }, workerGraceMs);
    }, timeoutMs);
    child.stdin.on('error', () => { /* An early worker exit closes stdin. */ });
    child.once('error', () => {
      clearTimeout(timer);
      if (!timedOut) fail(new Error('worker unavailable'));
    });
    child.once('close', code => {
      closed = true;
      clearTimeout(timer);
      // A child may exit on SIGTERM while a descendant in its group is still running.
      if (escalation && groupAlive()) return;
      clearTimeout(escalation);
      if (timedOut) fail(new Error('worker timed out'));
      else if (code !== 0) fail(new Error('worker failed'));
      else done();
    });
    child.stdin.end(JSON.stringify(params));
  });
}

export function createSimulationHandler(rootPath: string, specs = available, timeoutMs = workerTimeoutMs) {
  const root = resolve(rootPath);
  const cache = join(root, '.cache', 'jobs');
  const records = new Map<string, Job>();
  const queue: { job: Job; kind: Kind; params: Params }[] = [];
  let running = false;

  async function execute(job: Job, kind: Kind, params: Params) {
    const dir = join(cache, job.id);
    const spec = specs[kind];
    let owned = false;
    job.state = 'running';
    try {
      await mkdir(cache, { recursive: true, mode: 0o700 });
      if (!(await lstat(cache)).isDirectory()) throw new Error('invalid cache directory');
      if (await ready(dir) === kind) { job.state = 'ready'; return; }
      const { bavail, bsize } = await statfs(cache, { bigint: true });
      if (bavail * bsize < minimumFreeBytes) throw new Error('insufficient storage');
      await mkdir(dir, { mode: 0o700 });
      owned = true;
      await runWorker(root, spec, dir, job.baseUrl.slice(0, -1), params, timeoutMs);
      let bytes = 0;
      for (const name of spec.assets) {
        const stat = await lstat(join(dir, name));
        if (!stat.isFile() || !stat.size) throw new Error('incomplete outputs');
        bytes += stat.size;
      }
      if (bytes > outputLimit) throw new Error('output too large');
      for (const name of await readdir(dir)) {
        if (!spec.assets.includes(name)) await rm(join(dir, name), { recursive: true, force: true });
      }
      await writeFile(join(dir, '.ready'), kind, { mode: 0o600, flag: 'wx' });
      job.state = 'ready';
    } catch (error) {
      if (owned) await rm(dir, { recursive: true, force: true }).catch(() => {});
      job.state = 'failed';
      const reason = error instanceof Error && ['worker unavailable', 'worker timed out', 'insufficient storage'].includes(error.message)
        ? error.message : 'worker failed';
      job.error = reason === 'insufficient storage' ? 'At least 2 GiB of free disk space is required.' :
        reason === 'worker timed out' ? 'Simulation time limit reached.' : 'Simulation could not be completed.';
      console.warn(`[simulation-jobs] ${kind} ${job.id.slice(0, 12)}: ${reason}`);
    }
  }

  async function drain() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const { job, kind, params } = queue.shift()!;
        await execute(job, kind, params);
      }
    } finally { running = false; }
  }

  async function handle(req: IncomingMessage, res: ServerResponse, path: string) {
    const creation = req.method === 'POST' && path === api;
    checkLocal(req, creation);
    if (creation) {
      const { kind, params } = parse(await readJson(req), specs);
      const spec = specs[kind];
      const hash = createHash('sha256').update(JSON.stringify([schemaVersion, kind, params]));
      try {
        for (const input of [spec.script, ...(spec.inputs ?? [])]) hash.update(await readFile(join(root, input)));
        for (const input of spec.optionalInputs ?? []) {
          hash.update(`\0optional:${input}\0`);
          try { hash.update(await readFile(join(root, input))); }
          catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            hash.update('\0missing\0');
          }
        }
      } catch { throw new RequestError(503, 'Simulation worker unavailable'); }
      const id = hash.digest('hex');
      const baseUrl = `${api}/${id}/`;
      const dir = join(cache, id);
      if (await ready(dir) === kind) return send(res, 200, { id, baseUrl, state: 'ready' });
      const existing = records.get(id);
      if (existing && existing.state !== 'failed') return send(res, 202, existing);
      if (queue.length >= queueLimit) throw new RequestError(429, 'Simulation queue is full');
      for (const [key, record] of records) {
        if (records.size < 64) break;
        if (record.state === 'ready' || record.state === 'failed') records.delete(key);
      }
      const job: Job = { id, state: 'queued', baseUrl };
      records.set(id, job);
      queue.push({ job, kind, params });
      send(res, 202, job);
      void drain();
      return;
    }
    if (req.method !== 'GET') throw new RequestError(405, 'Method not allowed');
    const match = /^\/api\/simulations\/([a-f0-9]{64})(?:\/([a-z][a-z0-9.-]{0,62}))?$/.exec(path);
    if (!match) throw new RequestError(404, 'Simulation not found');
    const [, id, asset] = match;
    const dir = join(cache, id);
    const published = await ready(dir);
    if (!asset) {
      if (published) return send(res, 200, { id, baseUrl: `${api}/${id}/`, state: 'ready' });
      const job = records.get(id);
      if (!job) throw new RequestError(404, 'Simulation not found');
      return send(res, 200, job);
    }
    if (!published || !specs[published].assets.includes(asset)) throw new RequestError(404, 'Asset not found');
    const file = await open(join(dir, asset), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      .catch(() => { throw new RequestError(404, 'Asset not found'); });
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > outputLimit) throw new RequestError(404, 'Asset not found');
      res.writeHead(200, { 'Content-Type': asset.endsWith('.json') ? 'application/json; charset=utf-8' : 'application/gzip',
        'Content-Length': stat.size, 'Cache-Control': 'private, max-age=86400, immutable', 'X-Content-Type-Options': 'nosniff' });
      await pipeline(file.createReadStream({ autoClose: false }), res);
    } finally { await file.close(); }
  }

  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = req.url?.split('?', 1)[0];
    if (path !== api && !path?.startsWith(`${api}/`)) return next();
    void handle(req, res, path).catch(error => {
      req.resume();
      if (res.headersSent || res.destroyed) { res.destroy(); return; }
      if (error instanceof RequestError) send(res, error.status, { error: error.message });
      else send(res, 500, { error: 'Simulation service unavailable' });
    });
  };
}

export function simulationJobs(): Plugin {
  return {
    name: 'simulation-jobs',
    configResolved(config) {
      const deny = '**/.cache/jobs/**';
      if (!config.server.fs.deny.includes(deny)) config.server.fs.deny.push(deny);
    },
    configureServer(server) { server.middlewares.use(createSimulationHandler(server.config.root)); },
    configurePreviewServer(server) { server.middlewares.use(createSimulationHandler(server.config.root)); },
  };
}
