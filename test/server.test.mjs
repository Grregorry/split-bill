import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import assert from 'node:assert/strict';

async function startServer(database) {
  const process = spawn('node', ['server.mjs'], {
    cwd: new URL('../', import.meta.url),
    env: { ...globalThis.process.env, HOST: '127.0.0.1', PORT: '0', PATUNGAN_DB: database },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: process.stdout });
  const [line] = await once(lines, 'line');
  const origin = line.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  return {
    origin,
    async stop() {
      if (process.exitCode === null && process.signalCode === null) {
        const exited = once(process, 'exit');
        process.kill();
        await exited;
      }
    },
  };
}

async function send(origin, path, action, token, expectedStatus = 200) {
  const headers = { ...(token && { Authorization: `Bearer ${token}` }) };
  if (action) headers['Content-Type'] = 'application/json';
  const response = await fetch(origin + path, {
    method: action ? 'POST' : 'GET',
    headers,
    ...(action && { body: JSON.stringify(action) }),
  });
  const result = await response.json();
  assert.equal(response.status, expectedStatus, JSON.stringify(result));
  return result;
}

test('guests can claim the same item without overwriting each other on a persisted bill', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'patungan-test-'));
  const database = join(temporary, 'test.sqlite');
  let server;
  try {
    server = await startServer(database);
    const { origin } = server;
    const homepage = await fetch(origin);
    assert.equal(homepage.status, 200);
    assert.match(await homepage.text(), /src="\/app\.js"/);
    for (const asset of ['/app.js', '/styles.css']) {
      const response = await fetch(origin + asset);
      assert.equal(response.status, 200);
      await response.arrayBuffer();
    }
    const created = await send(origin, '/api/bills', { title: 'Dinner' }, null, 201);
    const host = created.token;
    const path = `/api/bills/${created.bill.id}`;
    const guestPage = await fetch(`${origin}/b/${created.bill.id}?guest=1`);
    assert.equal(guestPage.status, 200);
    assert.match(await guestPage.text(), /Patungan/);
    const added = await send(origin, path, { action: 'addItem', name: 'Sate', amount: 67001 }, host);
    const itemId = added.bill.items[0].id;
    const ayu = await send(origin, path, { action: 'join', name: 'Ayu' });
    const bima = await send(origin, path, { action: 'join', name: 'Bima' });
    await send(origin, path, { action: 'finalize' }, ayu.token, 403);
    await send(origin, path, { action: 'finalize' }, host, 409);

    await Promise.all([ayu, bima].map(guest => send(origin, path, {
      action: 'claim', itemId, memberId: 'ignored-for-guests', claimed: true,
    }, guest.token)));
    await send(origin, path, { action: 'charges', tax: 6700, service: 3350, discount: 10000 }, host);
    const finalized = await send(origin, path, { action: 'finalize' }, host);
    assert.equal(finalized.totals.total, 67051);
    assert.equal(finalized.totals.unassignedItems, 0);
    assert.equal(finalized.totals.people.reduce((sum, person) => sum + person.total, 0), 67051);
    assert.deepEqual(new Set(finalized.bill.items[0].claimants), new Set([ayu.access.memberId, bima.access.memberId]));
    await send(origin, path, { action: 'claim', itemId, claimed: false }, ayu.token, 409);

    await server.stop();
    server = await startServer(database);
    const persisted = await send(server.origin, path);
    assert.deepEqual(persisted.totals, finalized.totals);
    assert.equal(persisted.bill.finalized, true);
    assert.equal(persisted.access.host, false);
    assert.ok(persisted.bill.people.every(person => !('guestHash' in person)));
    const reopened = await send(server.origin, path, { action: 'reopen' }, host);
    assert.equal(reopened.bill.finalized, false);
  } finally {
    await server?.stop();
    await rm(temporary, { recursive: true, force: true });
  }
});
