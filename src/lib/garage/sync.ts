/**
 * How My Garage travels between devices through cloud save.
 *
 * Pure functions, no browser and no network: `lib/cloud/adapter.ts` is the thin layer that reads
 * and writes the store and calls these.
 *
 * The rule: nothing is lost, and a removal stays removed. Two devices edit the same garage while
 * apart. When they meet, the result holds everything either of them did:
 *
 *  - A car is identified by its `uid`. On one side only: it is kept, unless the other side
 *    removed it on purpose (see below).
 *  - A car on both sides: the copy with the later `changedAt` wins. A tie goes to this device. A
 *    car written before cloud save has no `changedAt` and counts as 0, so any real edit beats it.
 *  - Removing a car writes a record `{ uid, at }` into `removed`. A merge drops a car whose record
 *    is at least as new as the car itself, so the other device does not bring it back. A car
 *    edited after it was removed elsewhere stays: the later action wins either way.
 *  - Two different cars in the same bay: the lower uid keeps it, the other moves to the lowest
 *    free bay and is stamped, so the move travels too.
 *  - Capacity follows whichever side chose it last; when neither ever did, the larger one is kept
 *    so no bay is lost, and it grows to the next size when the cars do not fit.
 *
 * The one place something can still be left out: 50 bays is the largest garage, so a union of
 * more than 50 cars cannot all be held. `overflow` says how many.
 */
import { CAPACITY_TIERS, type Capacity, type Garage, type GarageEntry } from './model.ts';

/** Fired on the window after the cloud changed the garage, so an open garage page shows it. */
export const GARAGE_REPLACED_EVENT = 'markey:garage-replaced';

type Tombstone = { uid: string; at: number };

/** How many removal records a save keeps. A bound, not a time limit. */
export const MAX_TOMBSTONES = 500;

const at = (entry: GarageEntry): number => entry.changedAt ?? 0;

/** An entry without the field that only says when it was last touched. */
const content = (entry: GarageEntry): string => {
  const { changedAt: _ignored, ...rest } = entry;
  return JSON.stringify(rest);
};

/** Removal records of several lists in one: the latest `at` per uid, newest first, capped. */
function unionTombstones(...lists: (readonly Tombstone[] | undefined)[]): Tombstone[] {
  const latest = new Map<string, number>();
  for (const list of lists)
    for (const { uid, at: when } of list ?? [])
      latest.set(uid, Math.max(latest.get(uid) ?? 0, when));
  return [...latest]
    .map(([uid, when]) => ({ uid, at: when }))
    .sort((a, b) => b.at - a.at || (a.uid < b.uid ? -1 : 1))
    .slice(0, MAX_TOMBSTONES);
}

function stripStamp(entry: GarageEntry): GarageEntry {
  const { changedAt: _ignored, ...rest } = entry;
  return rest;
}

/**
 * Marks what this write changed, so a later merge knows who edited what and when.
 * `previous` is the garage as it was before the write (null when there was none).
 */
export function stampChange(previous: Garage | null, next: Garage, now: number): Garage {
  const before = new Map((previous?.entries ?? []).map((entry) => [entry.uid, entry]));
  const kept = new Set(next.entries.map((entry) => entry.uid));

  const entries = next.entries.map((entry) => {
    const old = before.get(entry.uid);
    // Unchanged content keeps its stamp (it may have none, from before cloud save).
    const changedAt =
      old && content(old) === content(entry) ? (old.changedAt ?? entry.changedAt) : now;
    return changedAt === undefined ? stripStamp(entry) : { ...entry, changedAt };
  });
  const emptied = [...before.keys()]
    .filter((uid) => !kept.has(uid))
    .map((uid) => ({ uid, at: now }));
  const removed = unionTombstones(previous?.removed, next.removed, emptied).filter(
    (tomb) =>
      !kept.has(tomb.uid) || tomb.at > (entries.find((e) => e.uid === tomb.uid)?.changedAt ?? 0),
  );

  const stamps = { ...previous?.stamps, ...next.stamps };
  if (previous && previous.capacity !== next.capacity) stamps.capacity = now;

  return {
    ...next,
    entries,
    ...(removed.length > 0 ? { removed } : {}),
    ...(Object.keys(stamps).length > 0 ? { stamps } : {}),
  };
}

export interface MergeResult {
  garage: Garage;
  /** Cars that came in from the other side. */
  added: number;
  /** Cars whose other-side copy replaced this side's. */
  updated: number;
  /** Cars the other side removed. */
  removed: number;
  /** Cars that did not fit in 50 bays and were left out. */
  overflow: number;
  /** This side holds something the other side lacks (so the result is worth uploading). */
  localAhead: boolean;
}

const bayCount = (n: number): Capacity => CAPACITY_TIERS.find((size) => size >= n) ?? 50;

/** JSON with sorted keys, so two equal values compare equal whatever order they were built in. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object)
      .filter((key) => object[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(object[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** The garage as text-comparable data, so two garages can be told equal. */
function canonical(garage: Garage): string {
  return stable({
    capacity: garage.capacity,
    stamps: { capacity: garage.stamps?.capacity ?? 0 },
    entries: [...garage.entries].sort((a, b) => (a.uid < b.uid ? -1 : 1)),
    removed: [...(garage.removed ?? [])].sort((a, b) => (a.uid < b.uid ? -1 : 1)),
  });
}

/**
 * Merges the cloud's garage into this device's. `local` is null when this browser has none yet.
 * `now` stamps cars that had to move to another bay.
 */
export function mergeGarage(local: Garage | null, remote: Garage, now: number): MergeResult {
  const mine: Garage = local ?? { capacity: remote.capacity, entries: [] };
  const tombstones = unionTombstones(mine.removed, remote.removed);
  const dead = new Map(tombstones.map((tomb) => [tomb.uid, tomb.at]));

  const own = new Map(mine.entries.map((entry) => [entry.uid, entry]));
  const theirs = new Map(remote.entries.map((entry) => [entry.uid, entry]));

  let added = 0;
  let updated = 0;
  const alive: GarageEntry[] = [];
  for (const uid of new Set([...own.keys(), ...theirs.keys()])) {
    const a = own.get(uid);
    const b = theirs.get(uid);
    const winner = a && b ? (at(b) > at(a) ? b : a) : (a ?? b)!;
    const removedAt = dead.get(uid);
    if (removedAt !== undefined && removedAt >= at(winner)) continue;
    if (!a) added += 1;
    else if (winner === b && content(a) !== content(b!)) updated += 1;
    alive.push(winner);
  }
  const removed = [...own.keys()].filter((uid) => !alive.some((entry) => entry.uid === uid)).length;

  // Capacity: the later choice, and with no choice on record the larger.
  const mc = mine.stamps?.capacity ?? 0;
  const rc = remote.stamps?.capacity ?? 0;
  let capacity: Capacity =
    rc > mc
      ? remote.capacity
      : mc > rc
        ? mine.capacity
        : mine.capacity >= remote.capacity
          ? mine.capacity
          : remote.capacity;
  const stamp = Math.max(mc, rc);

  // Every car needs a bay: grow the garage when the choice made is too small.
  const needed = bayCount(alive.length);
  if (needed > capacity) capacity = needed;

  // Bays: the lower uid keeps a contested bay, the other waits for the lowest free one.
  alive.sort((a, b) => a.slot - b.slot || (a.uid < b.uid ? -1 : 1));
  const taken = new Set<number>();
  const placed: GarageEntry[] = [];
  const waiting: GarageEntry[] = [];
  for (const entry of alive) {
    if (entry.slot < capacity && !taken.has(entry.slot)) {
      taken.add(entry.slot);
      placed.push(entry);
    } else waiting.push(entry);
  }
  let overflow = 0;
  let free = 0;
  for (const entry of waiting) {
    while (taken.has(free)) free += 1;
    if (free >= capacity) {
      overflow += 1;
      continue;
    }
    taken.add(free);
    placed.push({ ...entry, slot: free, changedAt: now });
  }
  placed.sort((a, b) => a.slot - b.slot);

  const live = new Set(placed.map((entry) => entry.uid));
  const kept = tombstones.filter(
    (tomb) =>
      !live.has(tomb.uid) || tomb.at > (placed.find((e) => e.uid === tomb.uid)?.changedAt ?? 0),
  );
  const garage: Garage = {
    capacity,
    entries: placed,
    ...(kept.length > 0 ? { removed: kept } : {}),
    ...(stamp > 0 ? { stamps: { capacity: stamp } } : {}),
  };
  return {
    garage,
    added,
    updated,
    removed,
    overflow,
    localAhead: canonical(garage) !== canonical(remote),
  };
}

/** "2 new cars, 1 updated" for the visitor, or null when nothing came in. */
export function describeMerge(result: MergeResult): string | null {
  const parts: string[] = [];
  if (result.added) parts.push(`${result.added} new ${result.added === 1 ? 'car' : 'cars'}`);
  if (result.updated) parts.push(`${result.updated} updated`);
  if (result.removed) parts.push(`${result.removed} removed`);
  return parts.length > 0 ? parts.join(', ') : null;
}
