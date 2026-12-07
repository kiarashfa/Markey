<script lang="ts">
  /**
   * The profile circle as Svelte draws it: the same markup and styles (`global.css`) as the
   * header's, which `paintAvatar()` in `lib/profile/profile.ts` fills.
   */
  import { avatarKind, lettersOf, type Profile } from '../../lib/profile/profile.ts';

  let {
    profile,
    size = 32,
  }: {
    profile: Pick<Profile, 'picture' | 'name' | 'letters' | 'tint'> | null | undefined;
    size?: number;
  } = $props();

  const kind = $derived(avatarKind(profile ?? null));
</script>

<span
  class="avatar"
  style:--av={`${size}px`}
  data-kind={kind}
  data-tint={kind === 'initials' ? profile?.tint : undefined}
>
  <svg class="avatar-icon" viewBox="0 0 24 24" aria-hidden="true"
    ><circle cx="12" cy="9" r="4"></circle><path d="M4.5 20.5c1.5-3.8 4.3-5.5 7.5-5.5s6 1.7 7.5 5.5"
    ></path></svg
  >
  {#if kind === 'picture'}
    <img class="avatar-img" src={profile?.picture} alt="" width={size} height={size} />
  {:else if kind === 'initials' && profile}
    <span class="avatar-glyph">{lettersOf(profile)}</span>
  {/if}
</span>
