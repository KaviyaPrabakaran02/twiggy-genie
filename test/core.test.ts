import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStore } from '../src/core.ts';
const load = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), 'utf8'));
let now = Date.parse('2026-12-22T13:00:00+05:30');
const s = createStore(load('restaurants'), load('dishes'), () => now);
const user = (diet: any = 'veg', allergens = ['peanut']) => s.auth(s.createUser({ diet, allergens, city: 'Bengaluru', budget: 500 }));
const bad = load('dishes').find((d: any) => d.restaurant_id === 'R001' && d.veg_type === 'nonveg').id;

test('diet and allergens are enforced', () => {
  const u = user();
  assert.throws(() => s.setItem(u, bad, 1), /blocked|closed/);
  assert.ok(s.search(u).length > 0);
  assert.equal(s.search(user('veg', ['mystery'])).length, 0);
});
test('confirmation: required, per user, voided by edits, expires, single use', () => {
  const u = user(), id = s.search(u, { maxPrice: 300 })[0].dishId;
  s.setItem(u, id, 1);
  assert.throws(() => s.place(u, 'made-up'), /confirmation/);
  const a = s.preview(u).confirmationId!;
  assert.throws(() => s.place(user(), a), /confirmation/);
  s.setItem(u, id, 2);
  assert.throws(() => s.place(u, a), /changed/);
  const b = s.preview(u).confirmationId!;
  now += 5 * 60_000;
  assert.throws(() => s.place(u, b), /expired/);
  const c = s.preview(u).confirmationId!;
  const o = s.place(u, c);
  assert.equal(o.status, 'PLACED');
  assert.throws(() => s.place(u, c), /confirmation/);
  assert.throws(() => s.track(user(), o.orderId), /not found/);
});
test('orders above 2000 ask twice', () => {
  const u = user();
  s.setItem(u, s.search(u).sort((a, b) => b.price - a.price)[0].dishId, 20);
  assert.equal(s.preview(u, { acknowledgeLargeOrder: true }).confirmationId, null);
  assert.ok(s.preview(u, { acknowledgeLargeOrder: true }).confirmationId);
});
