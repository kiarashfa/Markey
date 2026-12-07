<script lang="ts">
  /**
   * `/user/`: your profile. Markey has no account, so the profile is what this browser keeps for
   * you: the garage, and the cloud save that can carry it to other devices.
   *
   * It is also the page Dropbox sends the visitor back to after connecting (its redirect address
   * is `/Markey/user/`), so it finishes that sign-in on load.
   */
  import { onMount } from 'svelte';

  import { cloudConfig } from '../../lib/cloud/config.ts';
  import { finishDropbox, isDropboxReturn, startAutoSave } from '../../lib/cloud/index.ts';
  import { cloudState } from '../../lib/cloud/state.ts';
  import { GARAGE_FEATURE, GARAGE_VERSION, isGarage, type Garage } from '../../lib/garage/model.ts';
  import { GARAGE_REPLACED_EVENT } from '../../lib/garage/sync.ts';
  import { read as readStore } from '../../lib/storage/index.ts';
  import CloudSave from './CloudSave.svelte';

  let { garagePath, aboutPath }: { garagePath: string; aboutPath: string } = $props();

  let garage = $state<Garage | null>(null);
  let notice = $state('');
  let noticeError = $state(false);
  let ready = $state(false);

  const say = (message: string, error = false) => {
    notice = message;
    noticeError = error;
  };

  const cars = $derived(garage?.entries.length ?? 0);
  const owned = $derived(garage?.entries.filter((entry) => entry.ownership).length ?? 0);

  const read = () => {
    const stored = readStore(GARAGE_FEATURE, GARAGE_VERSION, isGarage);
    garage = stored.ok ? stored.data : null;
  };

  onMount(() => {
    read();
    ready = true;
    addEventListener(GARAGE_REPLACED_EVENT, read);
    addEventListener('storage', read);
    addEventListener(cloudConfig.events.changed, read);

    if (isDropboxReturn()) {
      say('Connecting Dropbox…');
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
      removeEventListener(GARAGE_REPLACED_EVENT, read);
      removeEventListener('storage', read);
      removeEventListener(cloudConfig.events.changed, read);
    };
  });

  const card = 'rounded-2xl border border-line bg-surface-1 p-5';
  const cardTitle = 'text-[0.6875rem] font-medium uppercase tracking-[0.14em] text-ink-muted';
  const link = 'text-ink underline decoration-line underline-offset-4 hover:decoration-ink';
</script>

{#if notice}
  <p
    role="status"
    data-testid="notice"
    class="mt-6 rounded-xl border bg-surface-1 px-4 py-3 text-sm {noticeError
      ? 'border-status-conflicting'
      : 'border-line-strong'}"
  >
    {notice}
  </p>
{/if}

<div class="mt-6 grid gap-6 md:grid-cols-2">
  <section class={card} aria-labelledby="kept-title">
    <h2 id="kept-title" class={cardTitle}>In this browser</h2>
    {#if !ready}
      <p class="mt-3 text-sm text-ink-secondary">Reading what is stored here…</p>
    {:else if cars === 0}
      <p class="mt-3 text-sm text-ink-secondary">
        Your garage is empty. Park the cars you like or own and they are kept here.
      </p>
    {:else}
      <dl class="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
        <dt class="text-ink-muted">Garage</dt>
        <dd class="text-ink" data-testid="cars">
          {cars}
          {cars === 1 ? 'car' : 'cars'} in {garage?.capacity} bays
        </dd>
        <dt class="text-ink-muted">Marked as owned</dt>
        <dd class="text-ink">{owned}</dd>
      </dl>
    {/if}
    <p class="mt-4 text-sm text-ink-secondary">
      <a href={garagePath} class={link}>Open My Garage</a>
      to park, edit, back up or share it.
    </p>
    <p class="mt-3 text-sm text-ink-secondary">
      There is no account and no server. Nothing leaves this browser unless you connect a cloud
      here, download a backup or share a link.
    </p>
  </section>

  <section class={card} aria-labelledby="cloud-title" data-testid="cloud-card">
    <h2 id="cloud-title" class={cardTitle}>Cloud save</h2>
    <div class="mt-3">
      <CloudSave onresult={say} />
    </div>
    <p class="mt-4 text-xs text-ink-muted">
      What is kept, and what Markey can see:
      <a href={`${aboutPath}#cloud-save`} class={link}>About, Cloud save</a>.
    </p>
  </section>
</div>
