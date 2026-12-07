// Cloud save in a real browser. Dropbox, Google sign-in and Drive are faked at the network
// (cloud-stub.ts, shared with the other projects), so no test reaches a real cloud.
//
// A cloud button only shows when the build has its ids, so build with them first (the ids in
// .env, or test ones):
//   GOOGLE_CLIENT_ID=test DROPBOX_APP_KEY=test npm run build
//   npm run test:e2e
import type { Page } from '@playwright/test';
import { dropboxReturnScript, stubCloud } from './cloud-stub.ts';
import { expect, test } from './standards/fixtures.ts';

const FILE = 'markey-save.json';
const PKCE = 'markey:dropbox-pkce';
const CLOUD = 'markey:cloud';

const notice = (page: Page) => page.getByTestId('notice');

const stored = (page: Page, key: string) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);

/** The garage the browser keeps (the store wraps it in { v, savedAt, data }). */
const garage = async (page: Page) => (await stored(page, 'markey:garage:v1'))?.data;

/** A garage with one car in bay 1, parked the way a visitor does it. */
async function withCar(page: Page, name = 'Audi A1 (8X)', bay = 1) {
  await page.goto('./garage/');
  await page.getByRole('button', { name: `Bay ${bay}, empty` }).click();
  await page.getByRole('button', { name }).first().click();
  await expect.poll(async () => (await garage(page))?.entries?.length).toBe(bay);
}

/** Leaves the browser as if it had just come back from Dropbox with the garage kept here. */
async function backFromDropbox(page: Page) {
  await page.evaluate(...dropboxReturnScript({ pkceKey: PKCE }));
  await page.goto('./user/?code=code-1&state=state-1');
  await expect(notice(page)).toContainText('Saved to Dropbox');
}

/** The cloud holds the file as another device left it. */
function otherDevice(
  cloud: { files: Map<string, { text: string }> },
  change: (garage: { entries: unknown[]; removed?: unknown }) => void,
) {
  const theirs = JSON.parse(cloud.files.get(FILE)?.text ?? '{}');
  change(theirs.garage);
  return JSON.stringify(theirs);
}

test.describe('cloud save', () => {
  test('coming back from Dropbox connects it and uploads the garage', async ({ page }) => {
    const cloud = await stubCloud(page);
    await withCar(page);
    await backFromDropbox(page);
    await expect(page).toHaveURL(/\/Markey\/user\/$/);
    expect(cloud.tokenBodies[0]).toContain('code_verifier=verifier-1');
    expect(cloud.uploads).toHaveLength(1);
    expect(JSON.parse(cloud.uploads[0] ?? '{}').garage.entries[0].carRef).toBe('audi-a1-8x-2010');
    expect(await stored(page, CLOUD)).toMatchObject({
      provider: 'dropbox',
      refresh: 'refresh-1',
      rev: cloud.files.get(FILE)?.rev,
      account: { email: 'sam@example.com' },
    });
    // The page shows the connection and when it saved.
    await expect(page.getByTestId('cloud-card')).toContainText('Connected as sam@example.com');
    await expect(page.getByTestId('cloud-card')).toContainText(/Saved to Dropbox · (just now|\d)/);
  });

  test('the Dropbox redirect address is the registered page, with its trailing slash', async ({
    page,
  }) => {
    await stubCloud(page);
    await page.goto('./user/');
    await page.getByRole('button', { name: 'Connect Dropbox' }).click();
    await page.waitForURL(/www\.dropbox\.com\/oauth2\/authorize/);
    const redirect = new URL(page.url()).searchParams.get('redirect_uri') ?? '';
    // On kiarashfa.github.io this is exactly https://kiarashfa.github.io/Markey/user/.
    expect(new URL(redirect).pathname).toBe('/Markey/user/');
    expect(redirect.endsWith('/Markey/user/')).toBe(true);
    expect(new URL(redirect).search).toBe('');
  });

  test('an answer that does not belong to this browser connects nothing', async ({ page }) => {
    await stubCloud(page);
    await page.goto('./user/?code=code-1&state=someone-else');
    await expect(notice(page)).toContainText('does not belong to this browser');
    expect(await stored(page, CLOUD)).toBeNull();
  });

  test('connecting Google Drive uploads the garage too', async ({ page }) => {
    const cloud = await stubCloud(page);
    await withCar(page);
    await page.goto('./user/');
    await page.getByRole('button', { name: 'Connect Google Drive' }).click();
    await expect(notice(page)).toContainText('Saved to Google Drive');
    expect(JSON.parse(cloud.uploads[0] ?? '{}').garage.entries[0].carRef).toBe('audi-a1-8x-2010');
    expect(await stored(page, CLOUD)).toMatchObject({ provider: 'google' });
  });

  test('a save from another device is merged in, not overwritten', async ({ page }) => {
    const cloud = await stubCloud(page);
    await withCar(page);
    await backFromDropbox(page);
    // The other device parked a second car in bay 6 and saved.
    cloud.put(
      FILE,
      otherDevice(cloud, (theirs) => {
        theirs.entries.push({
          uid: 'other-1',
          carRef: 'bmw-5-series-e39',
          slot: 5,
          addedAt: '2026-01-02',
          changedAt: Date.now() + 60_000,
        });
      }),
    );
    // A page checks for a save from another device at most every two minutes: force the check.
    await page.evaluate(() => sessionStorage.clear());
    await page.goto('./garage/');
    await expect.poll(async () => (await garage(page))?.entries?.length).toBe(2);
    // Both cars are still here, and the merged garage went back to the cloud.
    expect(
      (await garage(page)).entries
        .map((e: { carRef: string }) => e.carRef)
        .includes('bmw-5-series-e39'),
    ).toBe(true);
    await expect
      .poll(() => JSON.parse(cloud.files.get(FILE)?.text ?? '{}').garage?.entries?.length)
      .toBe(2);
    expect(await stored(page, CLOUD)).toMatchObject({ rev: cloud.files.get(FILE)?.rev });
  });

  test('a car removed on another device stays removed here', async ({ page }) => {
    const cloud = await stubCloud(page);
    await withCar(page);
    await backFromDropbox(page);
    const uid = (await garage(page)).entries[0].uid as string;
    cloud.put(
      FILE,
      otherDevice(cloud, (theirs) => {
        theirs.entries = [];
        theirs.removed = [{ uid, at: Date.now() + 60_000 }];
      }),
    );
    await page.evaluate(() => sessionStorage.clear());
    await page.goto('./garage/');
    await expect.poll(async () => (await garage(page))?.entries?.length).toBe(0);
    expect((await garage(page)).removed).toEqual([{ uid, at: expect.any(Number) }]);
  });

  test('changes are saved to the cloud by themselves', async ({ page }) => {
    const cloud = await stubCloud(page);
    await withCar(page);
    await backFromDropbox(page);
    expect(cloud.uploads).toHaveLength(1);
    // Parking a second car is a change: a few seconds later it is in the cloud, with no click.
    await page.goto('./garage/');
    await page.getByRole('button', { name: 'Bay 2, empty' }).click();
    await page.getByRole('button', { name: /^BMW / }).first().click();
    await expect
      .poll(() => JSON.parse(cloud.files.get(FILE)?.text ?? '{}').garage?.entries?.length, {
        timeout: 25_000,
      })
      .toBe(2);
    await expect.poll(async () => (await stored(page, CLOUD))?.savedAt).toBeTruthy();
  });

  test('when Dropbox needs you again the status says so', async ({ page }) => {
    const cloud = await stubCloud(page);
    await withCar(page);
    await backFromDropbox(page);
    cloud.revoked = true;
    // A save that cannot be renewed: the access is gone, so the dot asks for a new sign-in.
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('markey:cloud') ?? '{}');
      localStorage.setItem(
        'markey:cloud',
        JSON.stringify({ ...s, token: { access: 'old', expires: 1 } }),
      );
      localStorage.setItem(
        'markey:changed',
        JSON.stringify(new Date(Date.now() + 60_000).toISOString()),
      );
    });
    await page.goto('./user/');
    await expect
      .poll(async () => (await stored(page, CLOUD))?.problem, { timeout: 15_000 })
      .toBe('auth');
    await expect(page.getByTestId('cloud-card')).toContainText('needs you to sign in again');
    await expect(page.getByRole('button', { name: 'Sign in again' })).toBeVisible();
    // The header dot says the same from every page.
    await page.goto('./');
    await expect(page.locator('[data-profile-link] [data-cloud-dot]')).toHaveAttribute(
      'data-dot',
      'auth',
    );
  });

  test('disconnecting ends the access and keeps both copies', async ({ page }) => {
    const cloud = await stubCloud(page);
    await withCar(page);
    await backFromDropbox(page);
    await page.getByRole('button', { name: 'Disconnect' }).click();
    await expect(notice(page)).toContainText('Disconnected from Dropbox');
    expect(await stored(page, CLOUD)).toBeNull();
    expect(cloud.revokeCalls).toBe(1);
    // The save in the cloud stays, and so does the garage in this browser.
    expect(cloud.files.get(FILE)).toBeDefined();
    expect((await garage(page)).entries).toHaveLength(1);
    await expect(page.getByRole('button', { name: 'Connect Dropbox' })).toBeVisible();
    await page.goto('./');
    await expect(page.locator('[data-profile-link] [data-cloud-dot]')).not.toHaveAttribute(
      'data-dot',
      /.+/,
    );
  });
});
