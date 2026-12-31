import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { calculateBill } from './billing.mjs';

const databasePath = process.env.PATUNGAN_DB || fileURLToPath(new URL('./data/patungan.sqlite', import.meta.url));
if (databasePath !== ':memory:') await mkdir(dirname(resolve(databasePath)), { recursive: true });
const database = new DatabaseSync(databasePath);
database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS bills (
    id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL,
    body TEXT NOT NULL
  ) STRICT;
`);
const insertBill = database.prepare('INSERT INTO bills (id, revision, body) VALUES (?, 0, ?)');
const findBill = database.prepare('SELECT revision, body FROM bills WHERE id = ?');
const updateBill = database.prepare('UPDATE bills SET body = ?, revision = revision + 1 WHERE id = ? AND revision = ?');

const assets = new Map(await Promise.all([
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/app.js', 'app.js', 'text/javascript; charset=utf-8'],
  ['/styles.css', 'styles.css', 'text/css; charset=utf-8'],
].map(async ([route, file, type]) => [
  route, { type, content: await readFile(new URL(`./public/${file}`, import.meta.url)) },
])));
const billPath = /^\/b\/([a-f0-9-]{36})\/?$/;
const apiPath = /^\/api\/bills\/([a-f0-9-]{36})$/;
const maximumAmount = 100_000_000;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requiredText(value, label, max) {
  const cleaned = typeof value === 'string' ? value.trim() : '';
  if (!cleaned || cleaned.length > max) {
    throw new RequestError(400, `${label} must be between 1 and ${max} characters.`);
  }
  return cleaned;
}

function rupiah(value, label, minimum = 0) {
  if (!Number.isInteger(value) || value < minimum || value > maximumAmount) {
    throw new RequestError(400, `${label} must be in whole rupiah from ${minimum} to Rp100.000.000.`);
  }
  return value;
}

function hashToken(value) {
  return typeof value === 'string' && value.length <= 100
    ? createHash('sha256').update(value).digest('hex')
    : null;
}

function accessFor(request, bill) {
  const match = /^Bearer (\S+)$/.exec(request.headers.authorization || '');
  const tokenHash = hashToken(match?.[1]);
  return {
    host: tokenHash !== null && tokenHash === bill.hostHash,
    memberId: bill.people.find(person => person.guestHash && person.guestHash === tokenHash)?.id ?? null,
  };
}

function publicBill(bill, revision, access) {
  return {
    bill: {
      id: bill.id,
      title: bill.title,
      items: bill.items,
      people: bill.people.map(({ id, name }) => ({ id, name })),
      charges: bill.charges,
      finalized: bill.finalized,
      sample: bill.sample,
    },
    revision,
    access,
    totals: calculateBill(bill),
  };
}

function personFor(bill, id) {
  const person = bill.people.find(entry => entry.id === id);
  if (!person) throw new RequestError(404, 'This person could not be found.');
  return person;
}

function itemFor(bill, id) {
  const item = bill.items.find(entry => entry.id === id);
  if (!item) throw new RequestError(404, 'This item could not be found.');
  return item;
}

function addPerson(bill, value, guestHash = null) {
  const name = requiredText(value, 'Name', 35);
  if (bill.people.length >= 30) throw new RequestError(400, 'A bill can have up to 30 people.');
  if (bill.people.some(person => person.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    throw new RequestError(409, 'That name is already on the bill. Use a different name or ask the host to assign your items.');
  }
  const person = { id: randomUUID(), name, guestHash };
  bill.people.push(person);
  return person;
}

function addItem(bill, name, amount, claimants = []) {
  if (bill.items.length >= 100) throw new RequestError(400, 'A bill can have up to 100 items.');
  bill.items.push({ id: randomUUID(), name, amount, claimants });
}

function validateCharges(bill) {
  const subtotal = bill.items.reduce((sum, item) => sum + item.amount, 0);
  const { tax, service, discount } = bill.charges;
  if (!subtotal && (tax || service || discount)) {
    throw new RequestError(400, 'Clear the receipt adjustments before removing the last item.');
  }
  if (discount > subtotal + tax + service) {
    throw new RequestError(400, 'The discount cannot exceed the subtotal plus tax and service.');
  }
}

function createBill(payload) {
  const sample = payload.sample === true;
  const token = randomUUID();
  const bill = {
    id: randomUUID(),
    title: sample ? 'Dinner at Kopi Kota' : requiredText(payload.title, 'Bill name', 70),
    hostHash: hashToken(token),
    people: [],
    items: [],
    charges: { tax: 0, service: 0, discount: 0 },
    finalized: false,
    sample,
  };

  if (sample) {
    const ayu = addPerson(bill, 'Ayu');
    const bima = addPerson(bill, 'Bima');
    const cici = addPerson(bill, 'Cici');
    addItem(bill, 'Nasi Goreng Kampung', 45000, [ayu.id]);
    addItem(bill, 'Mie Ayam Jamur', 38000, [bima.id]);
    addItem(bill, 'Sate Ayam · 10 pcs', 62000, [ayu.id, bima.id, cici.id]);
    addItem(bill, 'Es Kopi Susu', 28000, [cici.id]);
    addItem(bill, 'Es Teh Manis', 18000);
    bill.charges = { tax: 19100, service: 9550, discount: 10000 };
  }

  insertBill.run(bill.id, JSON.stringify(bill));
  return { ...publicBill(bill, 0, { host: true, memberId: null }), token };
}

function applyAction(bill, access, payload) {
  const { action } = payload;
  if (action === 'reopen' && access.host) {
    bill.finalized = false;
    return {};
  }
  if (bill.finalized) throw new RequestError(409, 'This bill is finalized.');

  if (action === 'join') {
    if (access.host || access.memberId) throw new RequestError(409, 'You already have access to this bill.');
    const token = randomUUID();
    const person = addPerson(bill, payload.name, hashToken(token));
    return { token, memberId: person.id };
  }

  if (action === 'claim') {
    const memberId = access.host ? payload.memberId : access.memberId;
    if (!memberId) throw new RequestError(403, 'Join the bill before claiming items.');
    if (typeof payload.claimed !== 'boolean') throw new RequestError(400, 'Choose whether to claim this item.');
    personFor(bill, memberId);
    const item = itemFor(bill, payload.itemId);
    const claims = new Set(item.claimants);
    if (payload.claimed) claims.add(memberId);
    else claims.delete(memberId);
    item.claimants = [...claims];
    return {};
  }

  if (!access.host) throw new RequestError(403, 'Only the host can make this change.');

  switch (action) {
    case 'addItem':
      addItem(bill, requiredText(payload.name, 'Item name', 90), rupiah(payload.amount, 'Item amount', 1));
      break;
    case 'editItem': {
      const item = itemFor(bill, payload.itemId);
      item.name = requiredText(payload.name, 'Item name', 90);
      item.amount = rupiah(payload.amount, 'Item amount', 1);
      break;
    }
    case 'removeItem':
      itemFor(bill, payload.itemId);
      bill.items = bill.items.filter(item => item.id !== payload.itemId);
      break;
    case 'addPerson':
      addPerson(bill, payload.name);
      break;
    case 'charges':
      bill.charges = {
        tax: rupiah(payload.tax, 'Tax'),
        service: rupiah(payload.service, 'Service'),
        discount: rupiah(payload.discount, 'Discount'),
      };
      break;
    case 'finalize':
      if (!bill.items.length || bill.items.some(item => !item.claimants.length)) {
        throw new RequestError(409, 'Assign every receipt item before finalizing.');
      }
      bill.finalized = true;
      break;
    default:
      throw new RequestError(400, 'Unknown action.');
  }

  validateCharges(bill);
  return {};
}

async function readBody(request) {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new RequestError(415, 'Send a JSON request.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16384) throw new RequestError(413, 'Request is too large.');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new RequestError(400, 'The request is not valid JSON.');
  }
}

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

const server = http.createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  try {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (request.method === 'GET') {
      const asset = assets.get(pathname) ?? (billPath.test(pathname) ? assets.get('/') : null);
      if (asset) {
        response.writeHead(200, { 'Content-Type': asset.type });
        return response.end(asset.content);
      }
    }
    if (request.method === 'POST' && pathname === '/api/bills') {
      return json(response, 201, createBill(await readBody(request)));
    }
    const match = apiPath.exec(pathname);
    if (match && ['GET', 'POST'].includes(request.method)) {
      const payload = request.method === 'POST' ? await readBody(request) : null;
      const row = findBill.get(match[1]);
      if (!row) throw new RequestError(404, 'This bill could not be found.');
      const bill = JSON.parse(row.body);
      const access = accessFor(request, bill);
      if (!payload) return json(response, 200, publicBill(bill, row.revision, access));
      const result = applyAction(bill, access, payload);
      const update = updateBill.run(JSON.stringify(bill), bill.id, row.revision);
      if (!update.changes) throw new RequestError(409, 'The bill changed. Try again.');
      if (result.memberId) access.memberId = result.memberId;
      return json(response, 200, { ...publicBill(bill, row.revision + 1, access), ...(result.token && { token: result.token }) });
    }
    throw new RequestError(404, 'Page not found.');
  } catch (error) {
    if (error instanceof RequestError) return json(response, error.status, { error: error.message });
    console.error(error);
    return json(response, 500, { error: 'Something went wrong. Try again.' });
  }
});

server.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1', () => {
  console.log(`Patungan is running · http://${server.address().address}:${server.address().port}`);
});
