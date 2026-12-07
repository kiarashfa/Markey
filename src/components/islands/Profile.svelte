<script lang="ts">
  /**
   * `/user/`: your profile. Markey has no accounts and no passwords: the save file is the key.
   *
   * With nothing in this browser yet, the page offers the three ways in: open a save file, sign in
   * with your cloud, or start fresh. Otherwise it shows the profile (name and picture), the cloud
   * save, the save file (download and open) and signing out.
   *
   * It is also the page Dropbox sends the visitor back to after connecting (its redirect address
   * is `/Markey/user/`), so it finishes that sign-in on load.
   */
  import { onMount, tick } from 'svelte';

  import { cloudConfig } from '../../lib/cloud/config.ts';
  import { finishDropbox, isDropboxReturn, startAutoSave } from '../../lib/cloud/index.ts';
  import { cloudState, PROVIDERS, type CloudState } from '../../lib/cloud/state.ts';
  import { readLocalSave, writeLocalSave } from '../../lib/profile/io.ts';
  import {
    NAME_MAX,
    PROFILE_EVENT,
    updateProfile,
    type PictureSource,
    type Profile as ProfileData,
    type Tint,
  } from '../../lib/profile/profile.ts';
  import {
    EMPTY_SAVE,
    MAX_SAVE_BYTES,
    buildSave,
    hasWork,
    mergeSave,
    parseSave,
    type SaveData,
  } from '../../lib/profile/save.ts';
  import { signOut } from '../../lib/profile/signout.ts';
  import { GARAGE_REPLACED_EVENT } from '../../lib/garage/sync.ts';
  import Avatar from './Avatar.svelte';
  import CloudSave from './CloudSave.svelte';
  import PicturePicker from './PicturePicker.svelte';

  let {
    garagePath,
    aboutPath,
    photosSrc,
    creditsPath,
  }: { garagePath: string; aboutPath: string; photosSrc: string; creditsPath: string } = $props();

  let save = $state<SaveData>(EMPTY_SAVE);
  let cloud = $state<CloudState | null>(null);
  let ready = $state(false);
  let note = $state<{ text: string; error: boolean } | null>(null);

  let editing = $state(false);
  let nameDraft = $state('');
  let nameInput = $state<HTMLInputElement>();
  let picker = $state(false);
  let dragging = $state(false);
  let fileInput = $state<HTMLInputElement>();

  let pending = $state<{ name: string; data: SaveData } | null>(null);
  let importDialog = $state<HTMLDialogElement>();
  let outDialog = $state<HTMLDialogElement>();
  let leaving = $state(false);
  let leaveError = $state('');

  let credit = $state<{ text: string; name: string; url: string } | null>(null);

  const say = (text: string, error = false) => (note = { text, error });

  const profile = $derived(save.profile);
  const cars = $derived(save.garage?.entries.length ?? 0);
  const owned = $derived(save.garage?.entries.filter((e) => e.ownership).length ?? 0);
  const showProfile = $derived(hasWork(save) || !!cloud);

  const facts = $derived.by(() => {
    const kept =
      cars === 0
        ? 'Nothing in the garage yet'
        : `${cars} ${cars === 1 ? 'car' : 'cars'} in ${save.garage?.capacity} bays, ${owned} marked as owned`;
    const where = cloud ? `Saved to ${PROVIDERS[cloud.provider]}` : 'Saved in this browser only';
    return `${kept} · ${where}`;
  });

  function read() {
    save = readLocalSave();
    cloud = cloudState();
  }

  // The credit of a picture that came from an entry of the site.
  $effect(() => {
    const from: PictureSource | null | undefined = profile?.source;
    if (!profile?.picture || from?.kind !== 'entry') {
      credit = null;
      return;
    }
    let live = true;
    fetch(photosSrc)
      .then((response) => response.json())
      .then(
        (payload: {
          entries: { id: string; name: string; url: string; photos: { credit: string }[] }[];
        }) => {
          const found = payload.entries.find((e) => e.id === from.id);
          const photo = found?.photos[from.photo];
          if (live && found && photo)
            credit = { text: photo.credit, name: found.name, url: found.url };
        },
      )
      .catch(() => {
        if (live) credit = null;
      });
    return () => {
      live = false;
    };
  });

  onMount(() => {
    read();
    ready = true;
    const stops = [
      PROFILE_EVENT,
      GARAGE_REPLACED_EVENT,
      cloudConfig.events.changed,
      cloudConfig.events.cloud,
      'storage',
    ];
    for (const type of stops) addEventListener(type, read);

    if (isDropboxReturn()) {
      say('Connecting Dropbox');
      finishDropbox().then(
        (result) => {
          say(
            result.imported ? `Brought in ${result.imported} from Dropbox.` : 'Saved to Dropbox.',
          );
          read();
        },
        (error: unknown) =>
          say(error instanceof Error ? error.message : 'Dropbox did not connect.', true),
      );
    }
    if (cloudState()) startAutoSave();

    return () => {
      for (const type of stops) removeEventListener(type, read);
    };
  });

  /* ── Name and picture ─────────────────────────────────────────────── */

  async function editName() {
    nameDraft = profile?.name ?? '';
    editing = true;
    await tick();
    nameInput?.focus();
  }

  function saveName(event: SubmitEvent) {
    event.preventDefault();
    updateProfile({ name: nameDraft.trim().slice(0, NAME_MAX) });
    editing = false;
    read();
  }

  async function startFresh() {
    updateProfile({});
    read();
    await editName();
  }

  function setPicture(
    result: { picture: string; source: PictureSource } | { letters: string; tint: Tint },
  ) {
    if ('picture' in result) updateProfile({ picture: result.picture, source: result.source });
    else updateProfile({ letters: result.letters, tint: result.tint, picture: null, source: null });
    read();
  }

  function removePicture() {
    updateProfile({ picture: null, source: null, letters: '' });
    read();
  }

  /* ── The save file ────────────────────────────────────────────────── */

  function downloadSave() {
    const blob = new Blob([buildSave(readLocalSave())], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'markey-save.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function openFile(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_SAVE_BYTES)
      return say('That file is too large to be an Markey save file.', true);
    const parsed = parseSave(await file.text());
    if (!parsed.ok) return say(parsed.reason, true);
    const data: SaveData = { profile: parsed.profile, garage: parsed.garage };
    if (hasWork(readLocalSave())) {
      pending = { name: file.name, data };
      await tick();
      importDialog?.showModal();
    } else apply(file.name, data, 'merge');
  }

  function apply(name: string, data: SaveData, mode: 'merge' | 'replace') {
    const merged = mergeSave(mode === 'replace' ? EMPTY_SAVE : readLocalSave(), data, Date.now());
    if (!writeLocalSave(merged, { changed: true })) {
      return say(
        'This browser blocks site storage, so the save file could not be opened here.',
        true,
      );
    }
    read();
    if (mode === 'replace') say(`Opened ${name}. It replaced what was here.`);
    else
      say(
        merged.summary
          ? `Opened ${name}: ${merged.summary}.`
          : `Everything in ${name} was already here.`,
      );
  }

  function chosen(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    void openFile(file);
  }

  function dropped(event: DragEvent) {
    event.preventDefault();
    dragging = false;
    void openFile(event.dataTransfer?.files[0]);
  }

  function applyPending(mode: 'merge' | 'replace') {
    if (!pending) return;
    apply(pending.name, pending.data, mode);
    importDialog?.close();
  }

  /* ── Signing out ──────────────────────────────────────────────────── */

  async function askSignOut() {
    leaveError = '';
    await tick();
    outDialog?.showModal();
  }

  async function confirmSignOut() {
    leaving = true;
    leaveError = '';
    try {
      await signOut();
      outDialog?.close();
      read();
      say('Signed out. Nothing of yours is left in this browser.');
    } catch (error) {
      leaveError = error instanceof Error ? error.message : 'Signing out did not work.';
    } finally {
      leaving = false;
    }
  }

  const card = 'rounded-2xl border border-line bg-surface-1 p-5';
  const button =
    'pressable inline-flex items-center gap-2 rounded-full border border-line-strong bg-surface-0 px-4 py-2 text-sm text-ink-secondary transition-colors duration-150 hover:text-ink disabled:cursor-default disabled:opacity-60';
  const primary = `${button} !border-ink !bg-ink !text-surface-0`;
  const link = 'text-ink underline decoration-line underline-offset-4 hover:decoration-ink';
</script>

<input
  bind:this={fileInput}
  type="file"
  accept=".json,application/json"
  hidden
  onchange={chosen}
  data-testid="save-input"
/>

{#if note}
  <p
    role="status"
    data-testid="notice"
    class="type-data mt-6 rounded border bg-surface-1 px-4 py-3 text-sm text-ink {note.error
      ? 'border-status-conflicting'
      : 'border-line-strong'}"
  >
    {note.text}
  </p>
{/if}

{#if !ready}
  <div class="mt-6 h-40" aria-hidden="true"></div>
{:else if !showProfile}
  <p class="type-body mt-4 text-ink-secondary">
    Markey has no accounts and no passwords. Your save file is your key: bring it here, or let your
    own Google Drive or Dropbox keep it for you.
  </p>
  <div class="mt-6 grid gap-6 md:grid-cols-3" data-testid="welcome">
    <section
      class="{card} {dragging ? 'ring-2 ring-ink-muted' : ''}"
      aria-labelledby="way-open"
      ondragover={(e) => {
        e.preventDefault();
        dragging = true;
      }}
      ondragleave={() => (dragging = false)}
      ondrop={dropped}
    >
      <span class="type-data text-xs tracking-widest text-ink-muted">01</span>
      <h2 id="way-open" class="type-title mt-1 text-xl text-ink">Open your save file</h2>
      <p class="type-body mt-3 text-sm text-ink-secondary">
        Pick the file you downloaded from Markey before. Your garage and profile come back on this
        device.
      </p>
      <div
        class="mt-4 flex flex-col items-start gap-3 rounded border border-dashed border-line-strong p-4"
      >
        <span class="type-data text-sm text-ink-muted">Drop the file here, or</span>
        <button
          type="button"
          class={primary}
          onclick={() => fileInput?.click()}
          data-testid="open-file"
        >
          Choose file
        </button>
      </div>
    </section>

    <section class={card} aria-labelledby="way-cloud">
      <span class="type-data text-xs tracking-widest text-ink-muted">02</span>
      <h2 id="way-cloud" class="type-title mt-1 text-xl text-ink">Sign in with your cloud</h2>
      <p class="type-body mt-3 text-sm text-ink-secondary">
        Saved to Google Drive or Dropbox on another device? Connect the same one here and your
        garage comes with it.
      </p>
      <CloudSave compact onresult={say} />
    </section>

    <section class={card} aria-labelledby="way-fresh">
      <span class="type-data text-xs tracking-widest text-ink-muted">03</span>
      <h2 id="way-fresh" class="type-title mt-1 text-xl text-ink">Start fresh</h2>
      <p class="type-body mt-3 text-sm text-ink-secondary">
        New here? Add your name and a picture. Everything you keep in the garage stays in this
        browser until you choose otherwise.
      </p>
      <div class="mt-4 flex flex-wrap gap-2">
        <button type="button" class={button} onclick={startFresh} data-testid="start-fresh">
          Set up your profile
        </button>
        <a href={garagePath} class={button}>Open the garage</a>
      </div>
    </section>
  </div>
{:else}
  <section class="{card} mt-6 flex flex-wrap items-center gap-6" data-testid="profile-card">
    <Avatar {profile} size={112} />
    <div class="min-w-[16rem] flex-1">
      {#if editing}
        <form class="grid gap-2" onsubmit={saveName}>
          <label for="profile-name" class="type-data text-sm text-ink-muted">Your name</label>
          <div class="flex flex-wrap gap-2">
            <input
              id="profile-name"
              bind:this={nameInput}
              bind:value={nameDraft}
              maxlength={NAME_MAX}
              autocomplete="name"
              class="min-w-0 flex-1 rounded-lg border border-line-strong bg-surface-0 px-3 py-2 text-ink"
              data-testid="name-input"
            />
            <button type="submit" class={primary}>Save</button>
            <button type="button" class={button} onclick={() => (editing = false)}>Cancel</button>
          </div>
          <small class="type-data text-xs text-ink-muted">Shown only to you, on this site.</small>
        </form>
      {:else}
        <div class="flex flex-wrap items-center gap-3">
          {#if profile?.name}
            <span class="type-title text-2xl text-ink" data-testid="profile-name"
              >{profile.name}</span
            >
          {:else}
            <span class="type-title text-2xl text-ink-muted">Add your name</span>
          {/if}
          <button type="button" class={button} onclick={editName} data-testid="edit-name">
            Edit name
          </button>
        </div>
      {/if}
      <p class="type-data mt-1.5 text-sm text-ink-muted" data-testid="facts">{facts}</p>
      {#if credit}
        <p class="type-data mt-1 text-xs text-ink-muted">
          Picture: a photo of <a href={credit.url} class={link}>{credit.name}</a>, {credit.text}.
          <a href={creditsPath} class={link}>Credits</a>
        </p>
      {/if}
      <div class="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          class={button}
          onclick={() => (picker = true)}
          data-testid="change-picture"
        >
          Choose a picture
        </button>
        {#if profile?.picture || profile?.letters}
          <button type="button" class={button} onclick={removePicture}>Remove picture</button>
        {/if}
      </div>
    </div>
  </section>

  <div class="mt-6 grid gap-6 md:grid-cols-2">
    <section class={card} aria-labelledby="cloud-title" data-testid="cloud-card">
      <h2 id="cloud-title" class="type-title text-xl text-ink">Cloud save</h2>
      <div class="mt-3">
        <CloudSave onresult={say} />
      </div>
      <p class="type-data mt-4 text-xs text-ink-muted">
        What is kept, and what Markey can see:
        <a href={`${aboutPath}#cloud-save`} class={link}>About, Cloud save</a>.
      </p>
    </section>

    <section class={card} aria-labelledby="file-title">
      <h2 id="file-title" class="type-title text-xl text-ink">Save file</h2>
      <p class="type-body mt-3 text-sm text-ink-secondary">
        Your garage and your profile in one file you can keep, back up or move to another device.
      </p>
      <div class="mt-4 flex flex-wrap gap-2">
        <button type="button" class={primary} onclick={downloadSave} data-testid="download-save">
          Download save file
        </button>
        <button
          type="button"
          class={button}
          onclick={() => fileInput?.click()}
          data-testid="open-file"
        >
          Open a save file
        </button>
      </div>
      <p class="type-data mt-3 text-xs text-ink-muted">
        Opening a file joins what is already in this browser, or replaces it. You choose.
      </p>
      <p class="type-data mt-3 text-xs text-ink-muted">
        <a href={garagePath} class={link}>Open My Garage</a> to add, edit or share cars.
      </p>
    </section>

    <section class="{card} md:col-span-2" aria-labelledby="out-title">
      <h2 id="out-title" class="type-title text-xl text-ink">Sign out of this browser</h2>
      <p class="type-body mt-3 text-sm text-ink-secondary">
        Removes your profile and your garage from this browser, for example on a shared computer.
        {#if cloud}
          Your save stays in your {PROVIDERS[cloud.provider]}, so you can sign in again on any
          device.
        {:else if hasWork(save)}
          <b class="text-ink">
            Your work is only in this browser. Download your save file first if you want to keep it.
          </b>
        {/if}
      </p>
      <div class="mt-4">
        <button type="button" class={button} onclick={askSignOut} data-testid="sign-out">
          Sign out
        </button>
      </div>
    </section>
  </div>
{/if}

{#if picker}
  <PicturePicker
    {profile}
    {photosSrc}
    {creditsPath}
    onclose={() => (picker = false)}
    onsave={setPicture}
  />
{/if}

<dialog
  bind:this={importDialog}
  class="modal"
  aria-labelledby="import-title"
  onclose={() => (pending = null)}
  data-testid="import-dialog"
>
  <h2 id="import-title" class="type-title text-xl text-ink">Open this save file?</h2>
  <p class="type-body mt-2 text-sm text-ink-secondary">{pending?.name}</p>
  <div class="mt-4 grid gap-2">
    <button
      type="button"
      class="choice"
      onclick={() => applyPending('merge')}
      data-testid="import-merge"
    >
      <b>Join what is here</b>
      <span>Keeps both. The newer profile wins, and every car from both stays.</span>
    </button>
    <button
      type="button"
      class="choice"
      onclick={() => applyPending('replace')}
      data-testid="import-replace"
    >
      <b>Replace what is here</b>
      <span>This browser becomes exactly what the file holds.</span>
    </button>
  </div>
  <div class="mt-4 flex justify-end">
    <button type="button" class={button} onclick={() => importDialog?.close()}>Cancel</button>
  </div>
</dialog>

<dialog
  bind:this={outDialog}
  class="modal"
  aria-labelledby="out-dialog-title"
  data-testid="signout-dialog"
>
  <h2 id="out-dialog-title" class="type-title text-xl text-ink">Sign out of this browser?</h2>
  <p class="type-body mt-2 text-sm text-ink-secondary">
    {#if cloud}
      Your save is sent to {PROVIDERS[cloud.provider]} first, then your profile and your garage are removed
      from this browser. Your save stays in your {PROVIDERS[cloud.provider]}, so you can sign in
      again on any device.
    {:else}
      Your work is only in this browser. Signing out removes it. Download your save file first if
      you want to keep it.
    {/if}
  </p>
  {#if leaveError}
    <p class="type-data mt-3 text-sm text-status-conflicting" role="alert">{leaveError}</p>
  {/if}
  <div class="mt-4 flex flex-wrap justify-end gap-2">
    {#if !cloud}
      <button type="button" class={button} onclick={downloadSave}>Download save file</button>
    {/if}
    <button type="button" class={button} onclick={() => outDialog?.close()}>Cancel</button>
    <button
      type="button"
      class={primary}
      disabled={leaving}
      onclick={confirmSignOut}
      data-testid="confirm-sign-out"
    >
      {leaving ? 'Signing out' : 'Sign out'}
    </button>
  </div>
</dialog>

<style>
  .modal {
    width: min(28rem, calc(100vw - 2rem));
    margin: auto;
    padding: 1.5rem;
    border: 1px solid var(--color-line-strong);
    border-radius: 0.5rem;
    background: var(--color-surface-1);
    color: var(--color-ink);
  }
  .modal::backdrop {
    background: rgb(0 0 0 / 0.55);
  }
  .choice {
    display: grid;
    gap: 2px;
    padding: 0.75rem 1rem;
    border: 1px solid var(--color-line-strong);
    border-radius: 0.375rem;
    background: var(--color-surface-2);
    color: var(--color-ink);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .choice span {
    color: var(--color-ink-secondary);
    font-size: 0.8125rem;
  }
  .choice:hover {
    background: var(--color-surface-3);
  }
</style>
