// Cloud save, shared core. Identical in every repo (source of truth: Repo Organizer, cloud-core/src).
// The cloud code of this app: the engine wired to the app's own config.ts and adapter.ts. Import
// it where cloud saving is used (it is loaded on demand); pages that only need the dot import
// state.ts instead.

import { adapter } from './adapter.ts';
import { cloudConfig } from './config.ts';
import { createCloud } from './engine.ts';

export const {
  AVAILABLE,
  loadGoogle,
  connectGoogle,
  connectDropbox,
  isDropboxReturn,
  finishDropbox,
  disconnect,
  revoke,
  list,
  link,
  sync,
  startAutoSave,
  syncStatus,
} = createCloud(cloudConfig, adapter);
export { CloudError, cloudMessage } from './errors.ts';
export { PROVIDERS } from './types.ts';
export type {
  CloudCode,
  CloudState,
  Provider,
  RemoteFile,
  SyncResult,
  SyncStatus,
} from './types.ts';
