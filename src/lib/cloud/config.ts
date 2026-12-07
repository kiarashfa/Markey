// Cloud save settings of this app. The cloud code itself is shared (types.ts, engine.ts, ...).
// Keep this file small: pages that only show the dot import it. Never rename the file or the
// keys: visitors who connected a cloud already have saves and settings under these names.

import { href } from '../content/href.ts';
import type { CloudConfig } from './types.ts';

export const cloudConfig: CloudConfig = {
  fileName: 'markey-save.json',
  // The `markey:` prefix is the one the whole site uses for its own storage (lib/storage).
  keys: { cloud: 'markey:cloud', changed: 'markey:changed', pkce: 'markey:dropbox-pkce' },
  events: { cloud: 'markey:cloud', changed: 'markey:changed' },
  googleClientId: import.meta.env?.PUBLIC_GOOGLE_CLIENT_ID ?? '',
  dropboxAppKey: import.meta.env?.PUBLIC_DROPBOX_APP_KEY ?? '',
  // Registered with Dropbox exactly: https://kiarashfa.github.io/Markey/user/ (trailing slash).
  redirectUri: () => new URL(href('user'), location.origin).href,
};
