/**
 * What cloud save promises about the garage: nothing is lost when two devices
 * meet, and a car removed on one device stays removed.
 */
import { strict as assert } from 'node:assert';
import test from 'node:test';

import type { Garage, GarageEntry } from './model.ts';
import { describeMerge, mergeGarage, stampChange } from './sync.ts';

const arm = (uid: string, slot: number, extra: Partial<GarageEntry> = {}): GarageEntry => ({
  uid,
  carRef: `car-${uid}`,
  slot,
  addedAt: '2026-01-01',
  ...extra,
});

const garage = (entries: GarageEntry[], extra: Partial<Garage> = {}): Garage => ({
  capacity: 10,
  entries,
  ...extra,
});

const uids = (state: Garage) => state.entries.map((entry) => entry.uid);

test('a car only one device has is kept', () => {
  const merged = mergeGarage(garage([arm('a', 0)]), garage([arm('b', 1)]), 100);
  assert.deepEqual(uids(merged.garage), ['a', 'b']);
  assert.equal(merged.added, 1);
  assert.equal(merged.localAhead, true);
});

test('with no garage here, the cloud one comes in whole and nothing is ahead', () => {
  const remote = garage([arm('a', 0), arm('b', 4)]);
  const merged = mergeGarage(null, remote, 100);
  assert.deepEqual(uids(merged.garage), ['a', 'b']);
  assert.equal(merged.added, 2);
  assert.equal(merged.localAhead, false);
  assert.equal(describeMerge(merged), '2 new cars');
});

test('the later edit of the same car wins, either way round', () => {
  const older = arm('a', 0, { nickname: 'old', changedAt: 10 });
  const newer = arm('a', 0, { nickname: 'new', changedAt: 20 });
  assert.equal(
    mergeGarage(garage([older]), garage([newer]), 100).garage.entries[0]?.nickname,
    'new',
  );
  assert.equal(
    mergeGarage(garage([newer]), garage([older]), 100).garage.entries[0]?.nickname,
    'new',
  );
  assert.equal(mergeGarage(garage([older]), garage([newer]), 100).updated, 1);
});

test('a tie goes to this device', () => {
  const mine = arm('a', 0, { nickname: 'mine', changedAt: 10 });
  const theirs = arm('a', 0, { nickname: 'theirs', changedAt: 10 });
  assert.equal(
    mergeGarage(garage([mine]), garage([theirs]), 100).garage.entries[0]?.nickname,
    'mine',
  );
});

test('a car removed on the other device stays removed here', () => {
  const mine = garage([arm('a', 0, { changedAt: 10 }), arm('b', 1, { changedAt: 10 })]);
  const theirs = garage([arm('b', 1, { changedAt: 10 })], { removed: [{ uid: 'a', at: 50 }] });
  const merged = mergeGarage(mine, theirs, 100);
  assert.deepEqual(uids(merged.garage), ['b']);
  assert.equal(merged.removed, 1);
  assert.deepEqual(merged.garage.removed, [{ uid: 'a', at: 50 }]);
});

test('a car removed here is not brought back by the cloud copy', () => {
  const mine = garage([], { removed: [{ uid: 'a', at: 50 }] });
  const theirs = garage([arm('a', 0, { changedAt: 10 })]);
  assert.deepEqual(uids(mergeGarage(mine, theirs, 100).garage), []);
});

test('a car edited after it was removed elsewhere is kept', () => {
  const mine = garage([arm('a', 0, { nickname: 'edited', changedAt: 90 })]);
  const theirs = garage([], { removed: [{ uid: 'a', at: 50 }] });
  const merged = mergeGarage(mine, theirs, 100);
  assert.deepEqual(uids(merged.garage), ['a']);
  assert.deepEqual(merged.garage.removed ?? [], []);
});

test('a car from before cloud save (no stamp) loses to a deletion', () => {
  const merged = mergeGarage(
    garage([arm('a', 0)]),
    garage([], { removed: [{ uid: 'a', at: 5 }] }),
    100,
  );
  assert.deepEqual(uids(merged.garage), []);
});

test('two cars in the same bay both survive: the lower uid keeps it, the other moves', () => {
  const merged = mergeGarage(garage([arm('b', 2)]), garage([arm('a', 2)]), 100);
  assert.deepEqual(
    merged.garage.entries.map((entry) => [entry.uid, entry.slot]),
    [
      ['b', 0],
      ['a', 2],
    ],
  );
  // The move is stamped, so it travels to the other device too.
  assert.equal(merged.garage.entries.find((entry) => entry.uid === 'b')?.changedAt, 100);
});

test('the garage grows when the union does not fit', () => {
  const ten = Array.from({ length: 10 }, (_, i) => arm(`m${i}`, i));
  const more = Array.from({ length: 3 }, (_, i) => arm(`t${i}`, i));
  const merged = mergeGarage(garage(ten), garage(more), 100);
  assert.equal(merged.garage.capacity, 20);
  assert.equal(merged.garage.entries.length, 13);
  assert.equal(merged.overflow, 0);
});

test('more cars than the largest garage holds are counted, not hidden', () => {
  const fifty = Array.from({ length: 50 }, (_, i) => arm(`m${i}`, i));
  const merged = mergeGarage(
    garage(fifty, { capacity: 50 }),
    garage([arm('x1', 0), arm('x2', 1)], { capacity: 50 }),
    100,
  );
  assert.equal(merged.garage.entries.length, 50);
  assert.equal(merged.overflow, 2);
});

test('capacity follows the later choice; with no choice the larger capacity stays', () => {
  const mine = garage([], { capacity: 10, stamps: { capacity: 5 } });
  const theirs = garage([], { capacity: 20, stamps: { capacity: 9 } });
  const merged = mergeGarage(mine, theirs, 100).garage;
  assert.equal(merged.capacity, 20);
  assert.deepEqual(mergeGarage(garage([]), garage([], { capacity: 50 }), 100).garage.capacity, 50);
});

test('merging the same garage twice changes nothing and is not ahead', () => {
  const state = garage([arm('a', 0, { changedAt: 10 }), arm('b', 3, { changedAt: 20 })], {
    removed: [{ uid: 'z', at: 5 }],
  });
  const merged = mergeGarage(state, structuredClone(state), 100);
  assert.deepEqual(merged.garage, state);
  assert.equal(merged.localAhead, false);
  assert.equal(describeMerge(merged), null);
});

test('merging is the same from both sides once both have merged', () => {
  const a = garage([arm('a', 0, { changedAt: 10 }), arm('c', 2, { changedAt: 10 })]);
  const b = garage([arm('b', 0, { changedAt: 20 })], { removed: [{ uid: 'c', at: 30 }] });
  const first = mergeGarage(a, b, 100).garage;
  const second = mergeGarage(b, a, 100).garage;
  assert.deepEqual(uids(first).sort(), uids(second).sort());
  assert.deepEqual(first.removed, second.removed);
});

test('stampChange stamps what changed, tombstones what was removed and leaves the rest', () => {
  const before = garage([arm('a', 0, { changedAt: 10 }), arm('b', 1, { changedAt: 10 })]);
  const after = garage([
    arm('a', 0, { changedAt: 10 }),
    arm('b', 1, { changedAt: 10, nickname: 'x' }),
  ]);
  const stamped = stampChange(before, after, 200);
  assert.equal(stamped.entries[0]?.changedAt, 10);
  assert.equal(stamped.entries[1]?.changedAt, 200);

  const emptied = stampChange(before, garage([arm('a', 0, { changedAt: 10 })]), 300);
  assert.deepEqual(emptied.removed, [{ uid: 'b', at: 300 }]);
});

test('stampChange leaves an untouched old car without a stamp and notes a capacity change', () => {
  const before = garage([arm('a', 0)]);
  const stamped = stampChange(before, { ...before, capacity: 20 }, 400);
  assert.equal(stamped.entries[0]?.changedAt, undefined);
  assert.deepEqual(stamped.stamps, { capacity: 400 });
  assert.equal(stampChange(null, before, 400).stamps, undefined);
});

test('the first write of a car stamps it', () => {
  const stamped = stampChange(garage([]), garage([arm('a', 0)]), 500);
  assert.equal(stamped.entries[0]?.changedAt, 500);
});
