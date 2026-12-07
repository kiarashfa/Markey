/**
 * The profile and the save: what is kept, what is dropped, and what happens when two devices
 * (or a file and this browser) meet.
 */
import { strict as assert } from 'node:assert';
import test from 'node:test';

import { toBackupFile, type Garage, type GarageEntry } from '../garage/model.ts';
import { clampCrop, sourceRect } from './picture.ts';
import { avatarKind, cleanProfile, initialsOf, lettersOf, type Profile } from './profile.ts';
import { SAVE_KIND, buildSave, hasWork, mergeSave, parseSave } from './save.ts';

const PIC = 'data:image/webp;base64,UklGRg==';
const profile = (extra: Partial<Profile> = {}): Profile => ({
  name: 'Sam Kade',
  picture: null,
  letters: '',
  tint: 'blue',
  source: null,
  updatedAt: 100,
  ...extra,
});
const car = (uid: string, slot: number): GarageEntry => ({
  uid,
  carRef: `car-${uid}`,
  slot,
  addedAt: '2026-01-01',
});
const garage = (entries: GarageEntry[]): Garage => ({ capacity: 10, entries });

test('initials: two names give two letters, one name one, nothing gives nothing', () => {
  assert.equal(initialsOf('Sam Kade'), 'SK');
  assert.equal(initialsOf('  sam  '), 'S');
  assert.equal(initialsOf('Anna Maria Lopez'), 'AM');
  assert.equal(initialsOf(''), '');
  assert.equal(lettersOf(profile({ letters: 'ZZ' })), 'ZZ');
  assert.equal(lettersOf(profile()), 'SK');
});

test('the circle shows the picture, else initials, else the person icon', () => {
  assert.equal(avatarKind(profile({ picture: PIC })), 'picture');
  assert.equal(avatarKind(profile()), 'initials');
  assert.equal(avatarKind(profile({ name: '', letters: '' })), undefined);
  assert.equal(avatarKind(null), undefined);
});

test('a profile read from anywhere keeps only what is valid', () => {
  const cleaned = cleanProfile({
    name: `  ${'x'.repeat(60)}  `,
    picture: 'https://elsewhere.example/me.png',
    letters: 'abc!',
    tint: 'purple',
    source: { kind: 'entry', id: 'audi-a1', photo: 1 },
    updatedAt: -5,
    extra: 'dropped',
  });
  assert.ok(cleaned);
  assert.equal(cleaned.name.length, 40);
  assert.equal(cleaned.picture, null);
  assert.equal(cleaned.letters, 'AB');
  assert.equal(cleaned.tint, 'blue');
  assert.equal(cleaned.source, null, 'a source means nothing without its picture');
  assert.equal(cleaned.updatedAt, 0);
  assert.equal('extra' in cleaned, false);
  assert.equal(cleanProfile({ nope: true }), null);
  assert.equal(cleanProfile('x'), null);
});

test('a picture only counts as a small image data: URL, and keeps where it came from', () => {
  const ok = cleanProfile({
    name: 'S',
    picture: PIC,
    source: { kind: 'entry', id: 'audi-a1', photo: 2 },
  });
  assert.equal(ok?.picture, PIC);
  assert.deepEqual(ok?.source, { kind: 'entry', id: 'audi-a1', photo: 2 });
  assert.equal(
    cleanProfile({ name: 'S', picture: `data:image/svg+xml;base64,AAAA` })?.picture,
    null,
  );
  assert.equal(
    cleanProfile({ name: 'S', picture: `data:image/webp;base64,${'A'.repeat(90_000)}` })?.picture,
    null,
  );
});

test('a save file round-trips and says what it is', () => {
  const text = buildSave({ profile: profile(), garage: garage([car('a', 0)]) }, new Date(0));
  assert.equal(JSON.parse(text).kind, SAVE_KIND);
  const parsed = parseSave(text);
  assert.ok(parsed.ok);
  assert.equal(parsed.legacy, false);
  assert.equal(parsed.profile?.name, 'Sam Kade');
  assert.equal(parsed.garage?.entries.length, 1);
});

test('a garage backup or share file from before profiles still opens', () => {
  const parsed = parseSave(JSON.stringify(toBackupFile(garage([car('a', 0)]))));
  assert.ok(parsed.ok);
  assert.equal(parsed.legacy, true);
  assert.equal(parsed.profile, null);
  assert.equal(parsed.garage?.entries[0]?.uid, 'a');
});

test('files that are not ours are refused with a reason', () => {
  for (const text of ['not json', '[]', '{}', '{"kind":"markey-save","version":9}']) {
    const parsed = parseSave(text);
    assert.equal(parsed.ok, false, text);
  }
  const damaged = parseSave(JSON.stringify({ kind: SAVE_KIND, version: 1, garage: { nope: 1 } }));
  assert.equal(damaged.ok, false);
});

test('the newer profile wins, either way round, and the other is only replaced', () => {
  const older = profile({ name: 'Old', updatedAt: 10 });
  const newer = profile({ name: 'New', updatedAt: 20 });
  const a = mergeSave({ profile: older, garage: null }, { profile: newer, garage: null }, 1);
  assert.equal(a.profile?.name, 'New');
  assert.equal(a.summary, 'your profile');
  assert.equal(a.localAhead, false);
  const b = mergeSave({ profile: newer, garage: null }, { profile: older, garage: null }, 1);
  assert.equal(b.profile?.name, 'New');
  assert.equal(b.summary, null);
  assert.equal(b.localAhead, true);
});

test('a profile on one side only is kept, and brought in when it comes from the other', () => {
  const only = mergeSave({ profile: null, garage: null }, { profile: profile(), garage: null }, 1);
  assert.equal(only.profile?.name, 'Sam Kade');
  assert.equal(only.summary, 'your profile');
  const mine = mergeSave({ profile: profile(), garage: null }, { profile: null, garage: null }, 1);
  assert.equal(mine.profile?.name, 'Sam Kade');
  assert.equal(mine.localAhead, true);
});

test('the garages merge car by car and say what came in, with the profile', () => {
  const merged = mergeSave(
    { profile: null, garage: garage([car('a', 0)]) },
    { profile: profile(), garage: garage([car('b', 1)]) },
    1,
  );
  assert.deepEqual(
    merged.garage?.entries.map((e) => e.uid),
    ['a', 'b'],
  );
  assert.equal(merged.summary, '1 new car and your profile');
  assert.equal(merged.localAhead, true);
});

test('a garage here is kept when the cloud save has none', () => {
  const merged = mergeSave(
    { profile: null, garage: garage([car('a', 0)]) },
    { profile: profile(), garage: null },
    1,
  );
  assert.equal(merged.garage?.entries.length, 1);
  assert.equal(merged.localAhead, true);
});

test('there is work to lose only with a profile or a car', () => {
  assert.equal(hasWork({ profile: null, garage: null }), false);
  assert.equal(hasWork({ profile: null, garage: garage([]) }), false);
  assert.equal(hasWork({ profile: profile(), garage: null }), true);
  assert.equal(hasWork({ profile: null, garage: garage([car('a', 0)]) }), true);
});

test('the cropper keeps the circle covered and finds the square under it', () => {
  // A wide photo: at zoom 1 it can slide sideways but not up or down.
  const c = clampCrop({ zoom: 1, x: 9, y: 9 }, 400, 200);
  assert.equal(c.y, 0);
  assert.equal(c.x, 0.5);
  assert.equal(clampCrop({ zoom: 99, x: 0, y: 0 }, 200, 200).zoom, 4);
  assert.deepEqual(sourceRect({ zoom: 1, x: 0, y: 0 }, 400, 200), { sx: 100, sy: 0, side: 200 });
  assert.deepEqual(sourceRect({ zoom: 2, x: 0, y: 0 }, 400, 200), { sx: 150, sy: 50, side: 100 });
});
