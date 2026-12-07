// The profile page: the three ways in, the name and the picture (initials, a photo from the site,
// an uploaded photo), the save file, signing out, and the profile travelling in the cloud save.
// Cloud answers come from the shared stub (cloud-stub.ts). Needs a build made with the cloud ids.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { dropboxReturnScript, stubCloud } from './cloud-stub.ts';
import { expect, test } from './standards/fixtures.ts';

const FILE = 'markey-save.json';
const stored = (page: Page, key: string) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);
const profile = async (page: Page) => (await stored(page, 'markey:profile:v1'))?.data;
const garage = async (page: Page) => (await stored(page, 'markey:garage:v1'))?.data;
const header = (page: Page) => page.locator('[data-profile-link] .avatar');

/** A 1x1 PNG: enough for the cropper. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** A car in bay 1 of the garage, parked the way a visitor does it. */
async function parkCar(page: Page) {
  await page.goto('./garage/');
  await page.getByRole('button', { name: 'Bay 1, empty' }).click();
  await page.getByRole('button', { name: 'Audi A1 (8X)' }).first().click();
  await expect.poll(async () => (await garage(page))?.entries?.length).toBe(1);
}

/** A profile named Sam Kade, set up the way a visitor does it. */
async function withProfile(page: Page) {
  await page.goto('./user/');
  await page.getByTestId('start-fresh').click();
  await page.getByTestId('name-input').fill('Sam Kade');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('profile-name')).toHaveText('Sam Kade');
}

test.describe('profile', () => {
  test('a first visit offers three ways in, and the header shows the person icon', async ({
    page,
  }) => {
    await page.goto('./user/');
    const welcome = page.getByTestId('welcome');
    await expect(welcome.getByRole('heading', { level: 2 })).toHaveText([
      'Open your save file',
      'Sign in with your cloud',
      'Start fresh',
    ]);
    await expect(header(page)).not.toHaveAttribute('data-kind', /.+/);
    await expect(header(page).locator('.avatar-icon')).toBeVisible();
  });

  test('setting up a profile gives a name and initials, in the page and the header', async ({
    page,
  }) => {
    await withProfile(page);
    await expect(header(page)).toHaveAttribute('data-kind', 'initials');
    await expect(header(page)).toContainText('SK');
    expect(await profile(page)).toMatchObject({ name: 'Sam Kade', picture: null });
    await expect(page.locator('[data-profile-link]')).toHaveAttribute(
      'aria-label',
      'Your profile: Sam Kade',
    );
    // It stays after a reload, on another page too.
    await page.goto('./');
    await expect(header(page)).toContainText('SK');
  });

  test('initials can be chosen with a colour', async ({ page }) => {
    await withProfile(page);
    await page.getByTestId('change-picture').click();
    const dialog = page.getByTestId('picture-dialog');
    await dialog.getByRole('button', { name: 'Initials', exact: true }).click();
    await dialog.getByTestId('initials-input').fill('zq');
    await dialog.getByLabel('Violet').check({ force: true });
    await dialog.getByTestId('picture-save').click();
    await expect(header(page)).toHaveAttribute('data-tint', 'violet');
    await expect(header(page)).toContainText('ZQ');
    expect(await profile(page)).toMatchObject({ letters: 'ZQ', tint: 'violet', picture: null });
  });

  test('the picture dialog starts with five picks and an upload card, and search finds any entry', async ({
    page,
  }) => {
    await withProfile(page);
    await page.getByTestId('change-picture').click();
    const dialog = page.getByTestId('picture-dialog');
    const picks = dialog.getByTestId('photo-picks');
    await expect(picks.locator('.tile')).toHaveCount(6);
    await expect(picks.locator('.tile:not(.upload)')).toHaveCount(5);
    await expect(picks.getByTestId('upload-card')).toContainText('Upload yours');
    // The picks are chosen, not the first five of an alphabetical list.
    const names = await picks.locator('.tile:not(.upload) span').allTextContents();
    expect(names).not.toEqual([...names].sort());

    // Searching replaces the picks with every match.
    await dialog.getByTestId('photo-search').fill('bmw');
    await expect(dialog.getByTestId('photo-results').locator('.tile').first()).toBeVisible();
    await expect(picks).toHaveCount(0);
    await dialog.getByTestId('photo-search').fill('');
    await expect(picks).toBeVisible();

    // The last card leads to the upload tab.
    await picks.getByTestId('upload-card').click();
    await expect(dialog.getByRole('button', { name: 'Upload', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(dialog.getByRole('button', { name: 'Choose a photo' })).toBeVisible();
  });

  test('a photo from an entry of the site becomes the picture, with its credit', async ({
    page,
  }) => {
    await withProfile(page);
    await page.getByTestId('change-picture').click();
    const dialog = page.getByTestId('picture-dialog');
    await dialog.locator('.tile').first().click();
    await expect(dialog.getByTestId('picture-crop')).toBeVisible();
    await expect(dialog).toContainText('Credits are on the');
    await dialog.getByTestId('picture-save').click();
    await expect(header(page)).toHaveAttribute('data-kind', 'picture');
    const saved = await profile(page);
    expect(saved.picture).toMatch(/^data:image\/(webp|jpeg);base64,/);
    expect(saved.picture.length).toBeLessThan(80_000);
    expect(saved.source).toMatchObject({ kind: 'entry', photo: 0 });
    await expect(page.getByTestId('profile-card')).toContainText('Picture: a photo of');
  });

  test('the photo list only offers photos that may be reused', async ({ request, baseURL }) => {
    const response = await request.get(`${baseURL}profile-photos.json`);
    expect(response.ok()).toBe(true);
    const { entries, featured } = await response.json();
    expect(entries.length).toBeGreaterThan(10);
    expect(featured).toHaveLength(5);
    for (const id of featured) expect(entries.some((e: { id: string }) => e.id === id)).toBe(true);
    for (const entry of entries) {
      expect(entry.photos.length).toBeGreaterThan(0);
      for (const photo of entry.photos) expect(photo.credit).toMatch(/CC|Public domain|Licen/);
    }
  });

  test('an uploaded photo goes through the cropper and is stored small', async ({ page }) => {
    await withProfile(page);
    await page.getByTestId('change-picture').click();
    const dialog = page.getByTestId('picture-dialog');
    await dialog.getByRole('button', { name: 'Upload', exact: true }).click();
    await dialog.getByTestId('picture-input').setInputFiles({
      name: 'me.png',
      mimeType: 'image/png',
      buffer: PNG,
    });
    await expect(dialog.getByTestId('picture-crop')).toBeVisible();
    await dialog.getByTestId('picture-save').click();
    await expect(header(page)).toHaveAttribute('data-kind', 'picture');
    expect((await profile(page)).source).toEqual({ kind: 'upload' });
  });

  test('the save file comes back after signing out, and opening one joins or replaces', async ({
    page,
  }) => {
    await withProfile(page);
    await parkCar(page);
    await page.goto('./user/');
    await expect(page.getByTestId('facts')).toContainText('1 car in 10 bays');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-save').click(),
    ]);
    expect(download.suggestedFilename()).toBe('markey-save.json');
    const path = await download.path();
    const text = readFileSync(path, 'utf8');
    expect(JSON.parse(text)).toMatchObject({ kind: 'markey-save', profile: { name: 'Sam Kade' } });

    // Sign out: everything of the visitor's leaves this browser (no cloud, so it warns first).
    await page.getByTestId('sign-out').click();
    const out = page.getByTestId('signout-dialog');
    await expect(out).toContainText('Your work is only in this browser');
    await out.getByTestId('confirm-sign-out').click();
    await expect(page.getByTestId('notice')).toContainText('Signed out');
    await expect(page.getByTestId('welcome')).toBeVisible();
    expect(await stored(page, 'markey:profile:v1')).toBeNull();
    expect(await stored(page, 'markey:garage:v1')).toBeNull();
    await expect(header(page)).not.toHaveAttribute('data-kind', /.+/);

    // The save file is the key: opening it brings everything back.
    await page.getByTestId('save-input').setInputFiles(path);
    await expect(page.getByTestId('profile-name')).toHaveText('Sam Kade');
    await expect(page.getByTestId('facts')).toContainText('1 car in 10 bays');
    expect((await garage(page)).entries[0].carRef).toBe('audi-a1-8x-2010');

    // With something here already, opening a file asks: join or replace.
    await page.getByTestId('save-input').setInputFiles(path);
    const choose = page.getByTestId('import-dialog');
    await expect(choose).toBeVisible();
    await choose.getByTestId('import-merge').click();
    await expect(page.getByTestId('notice')).toContainText('already here');
  });

  test('a file that is not a save is refused and nothing changes', async ({ page }) => {
    await withProfile(page);
    await page.getByTestId('save-input').setInputFiles({
      name: 'other.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"hello":"world"}'),
    });
    await expect(page.getByTestId('notice')).toContainText('not a Markey save file');
    expect((await profile(page)).name).toBe('Sam Kade');
  });

  test('the profile travels in the cloud save, and the newer one wins', async ({ page }) => {
    const cloud = await stubCloud(page);
    await withProfile(page);
    await page.evaluate(...dropboxReturnScript({ pkceKey: 'markey:dropbox-pkce' }));
    await page.goto('./user/?code=code-1&state=state-1');
    await expect(page.getByTestId('notice')).toContainText('Saved to Dropbox');
    expect(JSON.parse(cloud.uploads[0] ?? '{}').profile.name).toBe('Sam Kade');

    // Another device renamed the profile later and saved.
    const theirs = JSON.parse(cloud.files.get(FILE)?.text ?? '{}');
    theirs.profile = { ...theirs.profile, name: 'From the laptop', updatedAt: Date.now() + 60_000 };
    cloud.put(FILE, JSON.stringify(theirs));
    await page.evaluate(() => sessionStorage.clear());
    await page.goto('./user/');
    await expect(page.getByTestId('profile-name')).toHaveText('From the laptop');
  });

  test('signing out with a cloud save saves first, ends the access and keeps the cloud copy', async ({
    page,
  }) => {
    const cloud = await stubCloud(page);
    await withProfile(page);
    await page.evaluate(...dropboxReturnScript({ pkceKey: 'markey:dropbox-pkce' }));
    await page.goto('./user/?code=code-1&state=state-1');
    await expect(page.getByTestId('notice')).toContainText('Saved to Dropbox');
    // A change that is still waiting: the name, edited just now.
    await page.getByTestId('edit-name').click();
    await page.getByTestId('name-input').fill('Sam K');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByTestId('sign-out').click();
    await page.getByTestId('signout-dialog').getByTestId('confirm-sign-out').click();
    await expect(page.getByTestId('welcome')).toBeVisible();
    expect(JSON.parse(cloud.files.get(FILE)?.text ?? '{}').profile.name).toBe('Sam K');
    expect(cloud.revokeCalls).toBe(1);
    expect(await stored(page, 'markey:cloud')).toBeNull();
    expect(await stored(page, 'markey:profile:v1')).toBeNull();
  });
});
