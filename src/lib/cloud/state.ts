// Cloud save, shared core. Identical in every repo (source of truth: Repo Organizer, cloud-core/src).
// The small part every page may import (the header's dot, "unsaved" checks) without the cloud code.

import { cloudConfig } from './config.ts';
import { createLocalState } from './local-state.ts';

export const {
  cloudState,
  writeCloudState,
  changedAt,
  markChanged,
  unsaved,
  cloudDot,
  onCloudChange,
} = createLocalState(cloudConfig);
export { PROVIDERS } from './types.ts';
export type { CloudDot, CloudState, Provider } from './types.ts';
