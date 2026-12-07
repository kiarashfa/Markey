<script lang="ts">
  /**
   * The profile picture dialog, three ways to make one:
   *  - a photo from an entry of this site (a list of entries with their reusable photos, built
   *    into `/profile-photos.json`, credited),
   *  - a photo the visitor uploads, or
   *  - initials on a colour.
   * Both kinds of photo go through the same round cropper (drag to place; slider, wheel or +/- to
   * zoom; arrow keys to move) and are stored as one small square image, so the save grows by a
   * few KB, not by the photo.
   */
  import { onDestroy, onMount, untrack } from 'svelte';

  import {
    cleanLetters,
    initialsOf,
    TINTS,
    type PictureSource,
    type Profile,
    type Tint,
  } from '../../lib/profile/profile.ts';
  import { clampCrop, decode, MAX_ZOOM, render, type Crop } from '../../lib/profile/picture.ts';
  import Avatar from './Avatar.svelte';

  interface SitePhoto {
    src: string;
    thumb: string;
    alt: string;
    credit: string;
  }
  interface SiteEntry {
    id: string;
    name: string;
    url: string;
    photos: SitePhoto[];
  }
  type Tab = 'site' | 'upload' | 'initials';
  type Result = { picture: string; source: PictureSource } | { letters: string; tint: Tint };

  let {
    profile,
    photosSrc,
    creditsPath,
    onclose,
    onsave,
  }: {
    profile: Profile | null;
    photosSrc: string;
    creditsPath: string;
    onclose: () => void;
    onsave: (result: Result) => void;
  } = $props();

  const TINT_NAMES: Record<Tint, string> = {
    blue: 'Blue',
    teal: 'Teal',
    green: 'Green',
    amber: 'Amber',
    rose: 'Rose',
    violet: 'Violet',
    slate: 'Slate',
  };
  const STAGE = 240;
  const D = 200;

  const first = untrack(() => profile);
  let dialog = $state<HTMLDialogElement>();
  let fileInput = $state<HTMLInputElement>();
  let tab = $state<Tab>(first?.source?.kind === 'upload' ? 'upload' : 'site');
  let error = $state('');

  // Initials.
  let letters = $state(first?.letters || initialsOf(first?.name ?? ''));
  let tint = $state<Tint>(first?.tint ?? 'blue');
  const clean = $derived(cleanLetters(letters));

  // Site photos.
  let entries = $state<SiteEntry[] | null>(null);
  let featured = $state<string[]>([]);
  let query = $state('');
  let entry = $state<SiteEntry | null>(null);
  let photoIndex = $state(0);
  const searching = $derived(query.trim() !== '');
  // The first view: five picked entries, then the "Upload yours" card (six tiles, two rows).
  const picks = $derived.by(() => {
    if (!entries) return [];
    const chosen = featured.flatMap((id) => entries?.find((e) => e.id === id) ?? []);
    return (chosen.length > 0 ? chosen : entries).slice(0, 5);
  });
  const shown = $derived.by(() => {
    if (!entries) return [];
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const list = words.length
      ? entries.filter((e) => words.every((w) => e.name.toLowerCase().includes(w)))
      : entries;
    return list.slice(0, 36);
  });

  // The cropper (shared by both kinds of photo).
  let bitmap = $state<ImageBitmap | null>(null);
  let src = $state('');
  let crop = $state<Crop>({ zoom: 1, x: 0, y: 0 });
  let source = $state<PictureSource | null>(null);
  const size = $derived(bitmap ? { w: bitmap.width, h: bitmap.height } : { w: 1, h: 1 });
  const short = $derived(Math.min(size.w, size.h));
  const imgW = $derived((size.w / short) * crop.zoom * D);
  const imgH = $derived((size.h / short) * crop.zoom * D);

  onMount(() => {
    dialog?.showModal();
    fetch(photosSrc)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error('not ok'))))
      .then((payload: { entries: SiteEntry[]; featured?: string[] }) => {
        entries = payload.entries;
        featured = payload.featured ?? [];
        const from = first?.source;
        if (from?.kind === 'entry') {
          const found = entries.find((e) => e.id === from.id);
          if (found) entry = found;
        }
      })
      .catch(() => {
        entries = [];
        error = 'The photos of the site could not load. Check the connection and try again.';
      });
  });
  onDestroy(() => {
    if (src) URL.revokeObjectURL(src);
    bitmap?.close();
  });

  function setBitmap(next: ImageBitmap, blob: Blob, from: PictureSource) {
    bitmap?.close();
    if (src) URL.revokeObjectURL(src);
    bitmap = next;
    src = URL.createObjectURL(blob);
    source = from;
    crop = { zoom: 1, x: 0, y: 0 };
  }

  async function pickFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    error = '';
    try {
      setBitmap(await decode(file), file, { kind: 'upload' });
    } catch (err) {
      error =
        (err as Error).message === 'tooBig'
          ? 'This file is too large. Pick a photo under 20 MB.'
          : 'This picture could not be opened. Try a JPEG, PNG or WebP photo.';
    }
  }

  async function pickPhoto(chosen: SiteEntry, index: number) {
    entry = chosen;
    photoIndex = index;
    error = '';
    const photo = chosen.photos[index];
    if (!photo) return;
    try {
      const response = await fetch(photo.src);
      if (!response.ok) throw new Error('not ok');
      const blob = await response.blob();
      setBitmap(await decode(blob), blob, { kind: 'entry', id: chosen.id, photo: index });
    } catch {
      error = 'That photo could not load. Try another.';
    }
  }

  function openEntry(chosen: SiteEntry) {
    void pickPhoto(chosen, 0);
  }

  function backToList() {
    bitmap?.close();
    bitmap = null;
    if (src) URL.revokeObjectURL(src);
    src = '';
    source = null;
    entry = null;
    error = '';
  }

  const set = (c: Crop) => (crop = clampCrop(c, size.w, size.h));
  let drag: { id: number; x: number; y: number; start: Crop } | null = null;
  function down(e: PointerEvent) {
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, start: { ...crop } };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (!drag || drag.id !== e.pointerId) return;
    set({
      ...drag.start,
      x: drag.start.x + (e.clientX - drag.x) / D,
      y: drag.start.y + (e.clientY - drag.y) / D,
    });
  }
  const up = () => (drag = null);
  function wheel(e: WheelEvent) {
    e.preventDefault();
    set({ ...crop, zoom: crop.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08) });
  }
  function key(e: KeyboardEvent) {
    const step = e.shiftKey ? 0.1 : 0.02;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const delta = moves[e.key];
    if (delta) set({ ...crop, x: crop.x + delta[0], y: crop.y + delta[1] });
    else if (e.key === '+' || e.key === '=') set({ ...crop, zoom: crop.zoom * 1.1 });
    else if (e.key === '-') set({ ...crop, zoom: crop.zoom / 1.1 });
    else return;
    e.preventDefault();
  }

  // A photo picked on one tab does not follow to the other: each tab starts its own.
  function show(next: Tab) {
    if (next === tab) return;
    tab = next;
    error = '';
    if (next !== 'initials') {
      bitmap?.close();
      bitmap = null;
      if (src) URL.revokeObjectURL(src);
      src = '';
      source = null;
    }
    if (next === 'site' && entry) void pickPhoto(entry, photoIndex);
  }

  const ready = $derived(tab === 'initials' ? !!clean : !!bitmap);
  function save() {
    if (tab === 'initials') {
      if (clean) onsave({ letters: clean, tint });
    } else if (bitmap && source) {
      onsave({ picture: render(bitmap, crop), source });
    }
    dialog?.close();
  }

  const credit = $derived(entry?.photos[photoIndex]?.credit ?? '');
  const button =
    'pressable inline-flex items-center gap-2 rounded-full border border-line-strong bg-surface-0 px-4 py-2 text-sm text-ink-secondary transition-colors duration-150 hover:text-ink disabled:cursor-default disabled:opacity-60';
</script>

<dialog
  bind:this={dialog}
  class="picker"
  aria-labelledby="pp-title"
  {onclose}
  data-testid="picture-dialog"
>
  <h2 id="pp-title" class="type-title text-xl text-ink">Your picture</h2>

  <div class="seg" role="group" aria-label="Where the picture comes from">
    <button type="button" aria-pressed={tab === 'site'} onclick={() => show('site')}>
      Markey photos
    </button>
    <button type="button" aria-pressed={tab === 'upload'} onclick={() => show('upload')}>
      Upload
    </button>
    <button type="button" aria-pressed={tab === 'initials'} onclick={() => show('initials')}>
      Initials
    </button>
  </div>

  <input
    bind:this={fileInput}
    class="sr-only"
    type="file"
    accept="image/*"
    tabindex="-1"
    aria-hidden="true"
    onchange={pickFile}
    data-testid="picture-input"
  />

  {#snippet cropper()}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="stage"
      style:--stage={`${STAGE}px`}
      role="img"
      aria-label="Photo position. Use the arrow keys to move it, plus and minus to zoom."
      tabindex="0"
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      onwheel={wheel}
      onkeydown={key}
      data-testid="picture-crop"
    >
      <img
        {src}
        alt=""
        draggable="false"
        style:width={`${imgW}px`}
        style:height={`${imgH}px`}
        style:left={`${STAGE / 2 + crop.x * D - imgW / 2}px`}
        style:top={`${STAGE / 2 + crop.y * D - imgH / 2}px`}
      />
    </div>
    <label class="type-data flex items-center gap-3 text-sm text-ink-muted">
      Zoom
      <input
        class="flex-1"
        type="range"
        min="1"
        max={MAX_ZOOM}
        step="0.01"
        value={crop.zoom}
        oninput={(e) => set({ ...crop, zoom: Number((e.currentTarget as HTMLInputElement).value) })}
      />
    </label>
  {/snippet}

  {#if tab === 'site'}
    {#if entry}
      <div class="flex flex-wrap items-center gap-3">
        <button type="button" class={button} onclick={backToList}>All entries</button>
        <b class="type-data text-sm text-ink">{entry.name}</b>
      </div>
      {#if entry.photos.length > 1}
        <div class="flex gap-2" role="group" aria-label="Photos of this entry">
          {#each entry.photos as photo, i (photo.src)}
            <button
              type="button"
              class="thumb"
              aria-label={`Photo ${i + 1}`}
              aria-pressed={i === photoIndex}
              onclick={() => pickPhoto(entry!, i)}
            >
              <img src={photo.thumb} alt="" loading="lazy" />
            </button>
          {/each}
        </div>
      {/if}
      {#if bitmap}
        {@render cropper()}
      {:else if !error}
        <p class="type-data text-sm text-ink-muted">Loading the photo</p>
      {/if}
      <p class="type-data text-xs text-ink-muted">
        Drag or use the arrow keys to move, and zoom to fit the part you like in the circle. Photo:
        {credit}. Credits are on the
        <a
          href={creditsPath}
          class="text-ink underline decoration-line underline-offset-4 hover:decoration-ink"
          target="_blank"
          rel="noopener"
        >
          Attributions page
        </a>.
      </p>
    {:else}
      <label class="type-data block text-sm text-ink-muted">
        Find a car
        <input
          type="search"
          class="mt-1 w-full rounded-lg border border-line-strong bg-surface-0 px-3 py-2 text-sm text-ink"
          placeholder={entries ? `Search ${entries.length} cars` : 'Search by name'}
          autocomplete="off"
          bind:value={query}
          data-testid="photo-search"
        />
      </label>
      {#if entries === null}
        <p class="type-data text-sm text-ink-muted">Loading the photos</p>
      {:else if searching}
        {#if shown.length === 0}
          <p class="type-data text-sm text-ink-muted">No car matches "{query}".</p>
        {:else}
          <ul class="tiles results" data-testid="photo-results">
            {#each shown as e (e.id)}
              <li>
                <button type="button" class="tile" onclick={() => openEntry(e)}>
                  <img src={e.photos[0]?.thumb} alt="" loading="lazy" />
                  <span>{e.name}</span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      {:else}
        <ul class="tiles" data-testid="photo-picks">
          {#each picks as e (e.id)}
            <li>
              <button type="button" class="tile" onclick={() => openEntry(e)}>
                <img src={e.photos[0]?.thumb} alt="" loading="lazy" />
                <span>{e.name}</span>
              </button>
            </li>
          {/each}
          <li>
            <button
              type="button"
              class="tile upload"
              onclick={() => show('upload')}
              data-testid="upload-card"
            >
              <span class="plate">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  ><path d="M12 16V5M7.5 9.5 12 5l4.5 4.5M5 19h14"></path></svg
                >
              </span>
              <span>Upload yours</span>
            </button>
          </li>
        </ul>
        <p class="type-data text-xs text-ink-muted">
          A few picks to start. Search above for any of the {entries.length} cars, then choose one of
          its photos: it is cropped to a small round picture kept inside your save file.
        </p>
      {/if}
    {/if}
  {:else if tab === 'upload'}
    {#if bitmap}
      {@render cropper()}
      <p class="type-data text-xs text-ink-muted">
        Drag or use the arrow keys to move, and zoom to fit your face in the circle. Kept as a small
        picture inside your save file.
      </p>
      <div>
        <button type="button" class={button} onclick={() => fileInput?.click()}>
          Choose another photo
        </button>
      </div>
    {:else}
      <button type="button" class="empty" onclick={() => fileInput?.click()}>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          ><rect x="3" y="5" width="18" height="14" rx="3"></rect><circle cx="9" cy="11" r="2"
          ></circle><path d="m21 16-5-5-8 8"></path></svg
        >
        Choose a photo
      </button>
    {/if}
  {:else}
    <div class="flex items-center gap-5">
      <Avatar profile={{ picture: null, name: '', letters: clean, tint }} size={88} />
      <label class="type-data grid gap-1.5 text-sm text-ink-muted">
        Letters
        <input
          type="text"
          class="w-28 rounded-lg border border-line-strong bg-surface-0 px-3 py-2 text-lg font-bold uppercase text-ink"
          bind:value={letters}
          maxlength="4"
          autocomplete="off"
          spellcheck="false"
          data-testid="initials-input"
        />
      </label>
    </div>
    <fieldset class="m-0 border-0 p-0">
      <legend class="type-data mb-2 text-sm text-ink-muted">Colour</legend>
      <div class="flex flex-wrap gap-1.5">
        {#each TINTS as c (c)}
          <label class="swatch" title={TINT_NAMES[c]}>
            <input
              type="radio"
              name="pp-tint"
              value={c}
              bind:group={tint}
              class="sr-only"
              aria-label={TINT_NAMES[c]}
            />
            <span
              class="avatar"
              style:--av="36px"
              data-kind="initials"
              data-tint={c}
              aria-hidden="true"
            ></span>
          </label>
        {/each}
      </div>
    </fieldset>
  {/if}

  {#if error}<p class="type-data text-sm text-status-conflicting" role="alert">{error}</p>{/if}

  <div class="flex flex-wrap justify-end gap-2">
    <button type="button" class={button} onclick={() => dialog?.close()}>Cancel</button>
    <button
      type="button"
      class="{button} !border-ink !bg-ink !text-surface-0"
      disabled={!ready}
      onclick={save}
      data-testid="picture-save"
    >
      Use this picture
    </button>
  </div>
</dialog>

<style>
  .picker {
    width: min(30rem, calc(100vw - 2rem));
    max-height: calc(100vh - 2rem);
    margin: auto;
    padding: 1.5rem;
    overflow: auto;
    border: 1px solid var(--color-line-strong);
    border-radius: 0.5rem;
    background: var(--color-surface-1);
    color: var(--color-ink);
  }
  .picker[open] {
    display: grid;
    gap: 1rem;
  }
  .picker::backdrop {
    background: rgb(0 0 0 / 0.55);
  }
  .seg {
    display: flex;
    gap: 2px;
    padding: 3px;
    border-radius: 9999px;
    background: var(--color-surface-2);
  }
  .seg button {
    flex: 1;
    min-height: 40px;
    border: 0;
    border-radius: 9999px;
    background: transparent;
    color: var(--color-ink-secondary);
    font: inherit;
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
  }
  .seg button[aria-pressed='true'] {
    background: var(--color-ink);
    color: var(--color-surface-0);
  }
  .stage {
    position: relative;
    width: var(--stage);
    height: var(--stage);
    margin: 0 auto;
    overflow: hidden;
    border-radius: 0.75rem;
    background: #222;
    cursor: grab;
    touch-action: none;
  }
  .stage:active {
    cursor: grabbing;
  }
  .stage img {
    position: absolute;
    max-width: none;
    user-select: none;
    pointer-events: none;
  }
  /* Dim outside the circle; a white ring marks it. */
  .stage::after {
    content: '';
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: radial-gradient(circle at center, transparent 99px, rgb(0 0 0 / 0.55) 100.5px);
  }
  .stage::before {
    content: '';
    position: absolute;
    z-index: 1;
    inset: 19px;
    pointer-events: none;
    border: 2px solid #fff;
    border-radius: 9999px;
  }
  .stage:focus-visible {
    outline: 3px solid var(--color-ink);
    outline-offset: 3px;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.625rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .tiles.results {
    max-height: 18rem;
    overflow: auto;
  }
  .tile {
    display: grid;
    gap: 4px;
    width: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-ink-secondary);
    font: inherit;
    font-size: 0.75rem;
    line-height: 1.25;
    text-align: left;
    cursor: pointer;
  }
  .tile img {
    width: 100%;
    aspect-ratio: 4 / 3;
    border: 1px solid var(--color-line);
    border-radius: 0.25rem;
    background: var(--color-surface-2);
    object-fit: cover;
  }
  .tile.upload .plate {
    display: grid;
    place-items: center;
    width: 100%;
    aspect-ratio: 4 / 3;
    border: 1.5px dashed var(--color-line-strong);
    border-radius: 0.25rem;
    color: var(--color-ink);
  }
  .tile.upload .plate svg {
    width: 28px;
    height: 28px;
  }
  .tile.upload:hover .plate,
  .tile.upload:focus-visible .plate {
    border-color: var(--color-ink);
    background: var(--color-surface-2);
  }
  .tile:hover img,
  .tile:focus-visible img {
    border-color: var(--color-ink);
  }
  .thumb {
    width: 4rem;
    height: 2.75rem;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--color-line);
    border-radius: 0.25rem;
    background: var(--color-surface-2);
    cursor: pointer;
  }
  .thumb[aria-pressed='true'] {
    outline: 2px solid var(--color-ink);
    outline-offset: 1px;
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .empty {
    display: grid;
    place-items: center;
    gap: 8px;
    min-height: 200px;
    border: 1.5px dashed var(--color-line-strong);
    border-radius: 0.75rem;
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .empty:hover {
    background: var(--color-surface-2);
  }
  .empty svg {
    width: 32px;
    height: 32px;
    color: var(--color-ink);
  }
  .swatch {
    display: inline-grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 9999px;
    cursor: pointer;
  }
  .swatch:has(input:checked) {
    box-shadow: inset 0 0 0 2px var(--color-ink);
  }
  .swatch:has(input:focus-visible) {
    outline: 3px solid var(--color-ink);
    outline-offset: 1px;
  }
</style>
