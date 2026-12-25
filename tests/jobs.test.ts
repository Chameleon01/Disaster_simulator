import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { test } from 'node:test';
import { createSimulationHandler, type WorkerSpec } from '../server/jobs';

type Job = { id: string; baseUrl: string; state: string; error?: string };

async function serverFor(root: string, timeout?: number) {
  const worker: WorkerSpec = {
    executable: process.execPath, script: 'worker.mjs', assets: ['report.json'],
    optionalInputs: ['street/validation/response.hpp', 'street/validation/openings.hpp'],
    arguments: dir => [dir], rules: { a: [0, 3, 1], b: [0, 3, 2], resistance: [.75, 1.25, 1] },
  };
  const ocean: WorkerSpec = {
    ...worker, optionalInputs: undefined, rules: { a: [0, 3, 1], b: [0, 3, 2] },
  };
  const handler = createSimulationHandler(root, { street: worker, ocean }, timeout);
  const server = createServer((req, res) => handler(req, res, () => {
    res.writeHead(404).end();
  }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing fixture port');
  const origin = `http://127.0.0.1:${address.port}`;
  return { origin, close: () => new Promise<void>(resolve => {
    server.close(() => resolve());
    server.closeAllConnections();
  }) };
}

async function submit(origin: string, params: unknown, headers: Record<string, string> = {}) {
  return fetch(`${origin}/api/simulations`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ kind: 'street', params }),
  });
}

async function submitKind(origin: string, kind: 'street' | 'ocean', params: unknown) {
  return fetch(`${origin}/api/simulations`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, params }),
  });
}

async function completed(origin: string, job: Job) {
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    const current = await (await fetch(origin + job.baseUrl.slice(0, -1))).json() as Job;
    if (current.state === 'ready' || current.state === 'failed') return current;
    await wait(20);
  }
  throw Error('Fixture worker did not finish');
}

const fixture = `
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
const dir = process.argv[2];
let data = '';
for await (const chunk of process.stdin) data += chunk;
const params = JSON.parse(data);
await appendFile('worker-calls', 'start '+params.a+'\\n');
process.on('SIGTERM', () => {
  appendFileSync('worker-calls','term '+params.a+'\\n');
  process.exit(143);
});
if (params.a === 3 && params.b === 3) {
  const descendant = \`
    const {appendFileSync} = require('node:fs');
    process.on('SIGTERM', () => appendFileSync('worker-calls','descendant term\\\\n'));
    appendFileSync('worker-calls','descendant start\\\\n');
    const heartbeat = setInterval(() => appendFileSync('worker-heartbeat','.'), 35);
    setTimeout(() => clearInterval(heartbeat), 10_000);
  \`;
  spawn(process.execPath, ['-e', descendant], { stdio: 'ignore' }).unref();
}
await setTimeout(params.a === 3 ? 9000 : 80);
await writeFile(join(dir,'report.json'),JSON.stringify(params));
await writeFile(join(dir,'private-log.txt'),'private fixture text');
await appendFile('worker-calls', 'end '+params.a+'\\n');
`;

test('local job queue deduplicates, serializes, publishes and reuses approved assets', async t => {
  const root = await mkdtemp(join(tmpdir(), 'simulation-jobs-'));
  await writeFile(join(root, 'worker.mjs'), fixture);
  const archived = Array.from({ length: 17 }, (_, i) => join(root, '.cache', 'jobs', i.toString(16).padStart(64, '0')));
  await Promise.all(archived.map(async dir => {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, '.ready'), 'street');
    await writeFile(join(dir, 'report.json'), 'existing result');
  }));
  const first = await serverFor(root);
  t.after(async () => { await first.close(); await rm(root, { recursive: true, force: true }); });
  const response = await submit(first.origin, { b: 2, a: 1 });
  assert.equal(response.status, 202);
  const one = await response.json() as Job;
  const dupe = await (await submit(first.origin, {})).json() as Job;
  const two = await (await submit(first.origin, { a: 2 })).json() as Job;
  assert.equal(one.id, dupe.id);
  assert.equal(two.state, 'queued');
  assert.equal((await completed(first.origin, one)).state, 'ready');
  assert.equal((await completed(first.origin, two)).state, 'ready');
  for (const dir of archived) assert.equal(await readFile(join(dir, 'report.json'), 'utf8'), 'existing result');
  assert.equal(await readFile(join(root, 'worker-calls'), 'utf8'), 'start 1\nend 1\nstart 2\nend 2\n');
  assert.deepEqual(await (await fetch(first.origin + one.baseUrl + 'report.json')).json(), { a: 1, b: 2, resistance: 1 });
  assert.equal((await fetch(first.origin + one.baseUrl + 'private-log.txt')).status, 404);
  await rm(join(root, '.cache', 'jobs', one.id, 'report.json'));
  await symlink(join(root, 'worker-calls'), join(root, '.cache', 'jobs', one.id, 'report.json'));
  assert.equal((await fetch(first.origin + one.baseUrl + 'report.json')).status, 404);
  const restarted = await serverFor(root);
  t.after(restarted.close);
  const reused = await submit(restarted.origin, { a: 2, b: 2 });
  assert.equal(reused.status, 200);
  assert.deepEqual(await reused.json(), { id: two.id, state: 'ready', baseUrl: two.baseUrl });
});

test('street resistance is restricted to supported values and normalized in the cache key', async t => {
  const root = await mkdtemp(join(tmpdir(), 'simulation-jobs-'));
  await writeFile(join(root, 'worker.mjs'), fixture);
  const { origin, close } = await serverFor(root);
  t.after(async () => { await close(); await rm(root, { recursive: true, force: true }); });

  const defaultJob = await (await submit(origin, { a: 1 })).json() as Job;
  const explicitDefault = await (await submit(origin, { a: 1, resistance: 1 })).json() as Job;
  assert.equal(defaultJob.id, explicitDefault.id);
  assert.equal((await completed(origin, defaultJob)).state, 'ready');
  for (const resistance of [.75, 1.25]) {
    const response = await submit(origin, { a: 1, resistance });
    assert.equal(response.status, 202);
    const job = await response.json() as Job;
    assert.notEqual(job.id, defaultJob.id);
    assert.equal((await completed(origin, job)).state, 'ready');
  }
  for (const resistance of [.749, .8, 1.01, 1.251, '1']) {
    assert.equal((await submit(origin, { a: 1, resistance })).status, 400);
  }
  assert.equal((await submitKind(origin, 'ocean', { a: 1, resistance: 1.25 })).status, 400);
});

test('street cache fingerprints optional response and opening headers when present', async t => {
  const root = await mkdtemp(join(tmpdir(), 'simulation-jobs-'));
  await writeFile(join(root, 'worker.mjs'), fixture);
  const responseHeader = join(root, 'street/validation/response.hpp');
  const openingsHeader = join(root, 'street/validation/openings.hpp');
  await mkdir(join(root, 'street/validation'), { recursive: true });
  await writeFile(responseHeader, 'response-v1');
  await writeFile(openingsHeader, 'openings-v1');
  const { origin, close } = await serverFor(root);
  t.after(async () => { await close(); await rm(root, { recursive: true, force: true }); });

  const first = await (await submit(origin, { a: 1 })).json() as Job;
  assert.equal((await completed(origin, first)).state, 'ready');
  const oceanFirst = await (await submitKind(origin, 'ocean', { a: 1 })).json() as Job;
  assert.equal((await completed(origin, oceanFirst)).state, 'ready');
  await writeFile(responseHeader, 'response-v2');
  const changedResponse = await (await submit(origin, { a: 1 })).json() as Job;
  assert.notEqual(first.id, changedResponse.id);
  assert.equal((await completed(origin, changedResponse)).state, 'ready');
  const oceanAfterResponseChange = await (await submitKind(origin, 'ocean', { a: 1 })).json() as Job;
  assert.equal(oceanFirst.id, oceanAfterResponseChange.id);
  assert.equal((await completed(origin, oceanAfterResponseChange)).state, 'ready');
  await writeFile(openingsHeader, 'openings-v2');
  const changedOpenings = await (await submit(origin, { a: 1 })).json() as Job;
  assert.notEqual(changedResponse.id, changedOpenings.id);
  assert.equal((await completed(origin, changedOpenings)).state, 'ready');
  const oceanAfterOpeningChange = await (await submitKind(origin, 'ocean', { a: 1 })).json() as Job;
  assert.equal(oceanFirst.id, oceanAfterOpeningChange.id);
  assert.equal((await completed(origin, oceanAfterOpeningChange)).state, 'ready');
});

test('submission enforces loopback origin, schema, body limits and sends SIGTERM at timeout', async t => {
  const root = await mkdtemp(join(tmpdir(), 'simulation-jobs-'));
  await writeFile(join(root, 'worker.mjs'), fixture);
  const { origin, close } = await serverFor(root, 500);
  t.after(async () => { await close(); await rm(root, { recursive: true, force: true }); });
  assert.equal((await submit(origin, {}, { Origin: 'https://example.test' })).status, 403);
  const hostStatus = await new Promise<number | undefined>((resolve, reject) => {
    get(`${origin}/api/simulations/${'0'.repeat(64)}`, { headers: { Host: 'example.test' } }, req => {
      req.resume();
      resolve(req.statusCode);
    }).on('error', reject);
  });
  assert.equal(hostStatus, 403);
  assert.equal((await submit(origin, {}, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await submit(origin, { a: -1 })).status, 400);
  assert.equal((await submit(origin, { a: null })).status, 400);
  assert.equal((await submit(origin, { extra: 1 })).status, 400);
  assert.equal((await submit(origin, { extra: 'a'.repeat(9000) })).status, 413);
  const job = await (await submit(origin, { a: 3 })).json() as Job;
  const failure = await completed(origin, job);
  assert.equal(failure.state, 'failed');
  assert.match(failure.error ?? '', /time limit/);
  assert.equal((await fetch(origin + job.baseUrl + 'report.json')).status, 404);
  if (process.platform !== 'win32') {
    assert.equal(await readFile(join(root, 'worker-calls'), 'utf8'), 'start 3\nterm 3\n');
  }
});

test('timeout escalates to the process group after its leader exits', {
  skip: process.platform === 'win32',
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'simulation-jobs-'));
  await writeFile(join(root, 'worker.mjs'), fixture);
  const { origin, close } = await serverFor(root, 1000);
  t.after(async () => { await close(); await rm(root, { recursive: true, force: true }); });
  const started = Date.now();
  const job = await (await submit(origin, { a: 3, b: 3 })).json() as Job;
  const failure = await completed(origin, job);
  assert.equal(failure.state, 'failed');
  assert.match(failure.error ?? '', /time limit/);
  assert.ok(Date.now() - started >= 4900, 'Waited for the descendant cleanup grace period');
  const calls = await readFile(join(root, 'worker-calls'), 'utf8');
  assert.match(calls, /descendant start/);
  assert.match(calls, /descendant term/);
  assert.match(calls, /term 3/);
  const heartbeat = join(root, 'worker-heartbeat');
  const stoppedAt = await readFile(heartbeat, 'utf8');
  await wait(140);
  assert.equal(await readFile(heartbeat, 'utf8'), stoppedAt, 'The descendant stopped after escalation');
  assert.equal((await fetch(origin + job.baseUrl + 'report.json')).status, 404);
});
