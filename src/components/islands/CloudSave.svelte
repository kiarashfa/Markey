<script lang="ts">
  /**
   * Cloud save on the profile page: connect Google Drive or Dropbox, see when it last saved,
   * save now or disconnect.
   *
   * Everything shown here comes from the connection kept in this browser (`lib/cloud/state.ts`)
   * and from the status the cloud code announces on `window`, so the section stays true when
   * another tab saves. The states, top to bottom: not connected; connected and saved; changes
   * waiting; the provider needs a sign-in again; the last save failed.
   */
  import { onMount } from 'svelte';

  import { cloudConfig } from '../../lib/cloud/config.ts';
  import {
    AVAILABLE,
    connectDropbox,
    connectGoogle,
    disconnect,
    loadGoogle,
    sync,
  } from '../../lib/cloud/index.ts';
  import {
    cloudDot,
    cloudState,
    onCloudChange,
    PROVIDERS,
    type CloudState,
    type Provider,
  } from '../../lib/cloud/state.ts';
  import type { SyncStatus } from '../../lib/cloud/types.ts';

  let { onresult }: { onresult: (message: string, error?: boolean) => void } = $props();

  let cloud = $state<CloudState | null>(null);
  let dot = $state<ReturnType<typeof cloudDot>>(null);
  let status = $state<SyncStatus['state']>('idle');
  let problem = $state('');
  let now = $state(Date.now());
  let busy = $state<Provider | null>(null);

  const order = (['google', 'dropbox'] as const).filter((p) => AVAILABLE[p]);

  const HOME: Record<Provider, string> = {
    google: 'A hidden app folder in your Drive. Markey sees only its own file.',
    dropbox: 'Its own app folder in your Dropbox. Markey sees only that folder.',
  };

  const read = () => {
    cloud = cloudState();
    dot = cloudDot(cloud);
    now = Date.now();
  };

  /** "just now", "4 min ago", "3 h ago", "yesterday", "12 Oct". */
  function ago(iso: string | null): string {
    if (!iso) return '';
    const min = Math.round((now - Date.parse(iso)) / 60_000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min} min ago`;
    if (min < 24 * 60) return `${Math.round(min / 60)} h ago`;
    if (min < 48 * 60) return 'yesterday';
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }

  onMount(() => {
    read();
    const off = onCloudChange(read);
    const onStatus = (event: Event) => {
      const detail = (event as CustomEvent<SyncStatus | undefined>).detail;
      if (!detail) return;
      status = detail.state;
      problem = 'error' in detail ? detail.error.message : '';
    };
    addEventListener(cloudConfig.events.cloud, onStatus);
    const tick = setInterval(() => (now = Date.now()), 30_000);
    return () => {
      off();
      removeEventListener(cloudConfig.events.cloud, onStatus);
      clearInterval(tick);
    };
  });

  async function run(provider: Provider, task: () => Promise<{ imported: string | null } | void>) {
    busy = provider;
    try {
      const result = await task();
      const label = PROVIDERS[cloud?.provider ?? provider];
      onresult(
        result?.imported ? `Brought in ${result.imported} from ${label}.` : `Saved to ${label}.`,
      );
    } catch (error) {
      onresult(error instanceof Error ? error.message : 'That did not work. Try again.', true);
    } finally {
      busy = null;
      read();
    }
  }

  function connect(provider: Provider): void {
    if (provider === 'google') {
      void run('google', connectGoogle);
      return;
    }
    busy = 'dropbox';
    onresult('Opening Dropbox…');
    connectDropbox().catch((error: unknown) => {
      busy = null;
      onresult(error instanceof Error ? error.message : 'Dropbox could not be opened.', true);
    });
  }

  async function unlink() {
    const label = cloud ? PROVIDERS[cloud.provider] : '';
    await disconnect();
    read();
    onresult(`Disconnected from ${label}. Your save there stays until you delete it.`);
  }

  // Google's sign-in window must open straight from a click, so its script loads on approach.
  const warm = () => {
    if (AVAILABLE.google) loadGoogle().catch(() => {});
  };

  const line = $derived.by(() => {
    if (!cloud) return '';
    const where = PROVIDERS[cloud.provider];
    if (status === 'saving' || busy) return `Saving to ${where}…`;
    if (dot === 'auth') return `${where} needs you to sign in again.`;
    if (status === 'error' && problem) return problem;
    if (dot === 'pending') return 'Changes waiting to be saved.';
    return cloud.savedAt ? `Saved to ${where} · ${ago(cloud.savedAt)}` : `Connected to ${where}.`;
  });
  const tone = $derived(status === 'error' && dot !== 'auth' ? 'error' : (dot ?? 'saved'));

  const button =
    'pressable inline-flex items-center gap-2 rounded-full border border-line-strong bg-surface-0 px-4 py-2 text-sm text-ink-secondary transition-colors duration-150 hover:text-ink disabled:cursor-default disabled:opacity-60';
</script>

{#snippet logo(provider: Provider)}
  {#if provider === 'google'}
    <svg class="size-5 shrink-0" viewBox="0 0 87.3 78" aria-hidden="true"
      ><path
        fill="#0066da"
        d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3L27.5 53H0c0 1.55.4 3.1 1.2 4.5z"
      ></path><path
        fill="#00ac47"
        d="M43.65 25 29.9 1.2c-1.35.8-2.5 1.9-3.3 3.3L1.2 48.5A9 9 0 0 0 0 53h27.5z"
      ></path><path
        fill="#ea4335"
        d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H59.8l5.85 11.5z"
      ></path><path
        fill="#00832d"
        d="M43.65 25 57.4 1.2C56.05.4 54.5 0 52.9 0H34.4c-1.6 0-3.15.45-4.5 1.2z"
      ></path><path
        fill="#2684fc"
        d="M59.8 53H27.5L13.75 76.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z"
      ></path><path
        fill="#ffba00"
        d="M73.4 26.5 60.7 4.5c-.8-1.4-1.95-2.5-3.3-3.3L43.65 25 59.8 53h27.45c0-1.55-.4-3.1-1.2-4.5z"
      ></path></svg
    >
  {:else}
    <svg class="size-5 shrink-0" viewBox="0 0 43 40" aria-hidden="true"
      ><path
        fill="#0061fe"
        d="M12.5 0 0 8.1l8.7 6.9 12.6-7.8zM0 21.9l12.5 8.2 8.8-7.4-12.6-7.7zm21.3.8 8.8 7.4 12.4-8.2-8.6-6.9zm21.2-14.6L30.1 0l-8.8 7.2 12.6 7.8zM21.4 24.3l-8.9 7.3-3.8-2.4v2.7l12.7 7.6 12.6-7.6v-2.7l-3.8 2.4z"
      ></path></svg
    >
  {/if}
{/snippet}

{#if order.length === 0}
  <p class="type-body text-sm text-ink-secondary" data-testid="cloud-unavailable">
    Cloud save is not switched on in this copy of Markey. Your garage still works, and a backup file
    works everywhere.
  </p>
{:else if !cloud}
  <p class="type-body text-sm text-ink-secondary">
    Keep your garage in your own cloud. It saves by itself after each change and follows you to your
    other devices. Markey keeps one file in a private app folder of your account and never sees
    anything else there.
  </p>
  <div class="mt-4 flex flex-wrap gap-2">
    {#each order as p (p)}
      <button
        type="button"
        class={button}
        disabled={busy !== null}
        onpointerenter={warm}
        onfocus={warm}
        onclick={() => connect(p)}
      >
        {@render logo(p)}
        {busy === p ? 'Connecting…' : `Connect ${PROVIDERS[p]}`}
      </button>
    {/each}
  </div>
{:else}
  <div
    class="flex items-center gap-3 rounded-xl border border-line-strong p-3"
    title={HOME[cloud.provider]}
  >
    {@render logo(cloud.provider)}
    <div class="min-w-0">
      <p class="text-sm font-medium text-ink">{PROVIDERS[cloud.provider]}</p>
      <p class="text-xs break-words text-ink-secondary">
        Connected{cloud.account?.email ? ` as ${cloud.account.email}` : ''}
      </p>
    </div>
  </div>

  <p
    class="mt-3 flex items-center gap-2.5 rounded-xl bg-surface-2 px-3 py-2 text-sm text-ink"
    data-tone={tone}
  >
    <i
      aria-hidden="true"
      class="size-2.5 shrink-0 rounded-full {tone === 'saved'
        ? 'bg-status-verified'
        : tone === 'pending'
          ? 'bg-status-estimated'
          : 'bg-status-conflicting'}"
    ></i>
    <span>{line}</span>
  </p>

  <div class="mt-3 flex flex-wrap gap-2">
    <button
      type="button"
      class={button}
      disabled={busy !== null || status === 'saving'}
      onpointerenter={warm}
      onclick={() => run(cloud!.provider, () => sync({ interactive: true }))}
    >
      {dot === 'auth' ? 'Sign in again' : 'Save now'}
    </button>
    <button type="button" class={button} disabled={busy !== null} onclick={unlink}>
      Disconnect
    </button>
  </div>
  <p class="mt-3 text-xs text-ink-muted">
    Saves by itself a few seconds after each change. Disconnecting leaves your save in your cloud.
  </p>
{/if}
