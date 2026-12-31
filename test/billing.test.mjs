import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateBill } from '../billing.mjs';

const people = ['ayu', 'bima', 'cici'].map(id => ({ id, name: id }));

test('the sample receipt reconciles with a shared dish and an unassigned line', () => {
  const summary = calculateBill({
    people,
    items: [
      { amount: 45000, claimants: ['ayu'] },
      { amount: 38000, claimants: ['bima'] },
      { amount: 62000, claimants: ['ayu', 'bima', 'cici'] },
      { amount: 28000, claimants: ['cici'] },
      { amount: 18000, claimants: [] },
    ],
    charges: { tax: 19100, service: 9550, discount: 10000 },
  });
  assert.equal(summary.subtotal, 191000);
  assert.equal(summary.total, 209650);
  assert.equal(summary.unassignedItems, 1);
  assert.deepEqual(summary.people.map(person => person.total), [72080, 64395, 53417]);
  assert.equal(summary.unassigned, 19758);
});

test('odd rupiah and tied remainders settle deterministically in join order', () => {
  const bill = {
    people,
    items: [{ amount: 100, claimants: ['cici', 'bima', 'ayu'] }],
    charges: { tax: 1, service: 1, discount: 1 },
  };
  const result = calculateBill(bill);
  assert.deepEqual(result.people.map(person => person.total), [35, 33, 33]);
  assert.equal(result.total, 101);
});

test('a full discount never leaves a participant with a negative share', () => {
  const result = calculateBill({
    people,
    items: [
      { amount: 1, claimants: ['ayu'] },
      { amount: 1, claimants: ['bima'] },
      { amount: 1, claimants: ['cici'] },
    ],
    charges: { tax: 1, service: 1, discount: 5 },
  });
  assert.deepEqual(result.people.map(person => person.total), [0, 0, 0]);
  assert.equal(result.total, 0);
});
