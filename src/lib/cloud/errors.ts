// Cloud save, shared core. Identical in every repo (source of truth: Repo Organizer, cloud-core/src).
// Every problem is a CloudError with a code (types.ts) and parameters. `message` is the English
// text below; an app with translations reads `error.code` and `error.params` instead.

import type { CloudCode, CloudParams } from './types.ts';

export const CLOUD_MESSAGES: Record<CloudCode, string> = {
  gisLoad: 'Google sign-in could not load. Check the connection (or a blocker) and try again.',
  gisStart: 'Google sign-in did not start. Reload the page and try again.',
  googleUnfinished: 'Google sign-in did not finish.',
  googleScope:
    'Google Drive access was not allowed, so nothing can be saved there. Connect again and tick the Drive box.',
  popupClosed: 'The Google window closed before it finished.',
  popupBlocked:
    'The Google sign-in window could not open. Allow pop-ups for this site and try again.',
  googleAgain: 'Google needs you to sign in again.',
  googleClick: 'Google needs a click to save again.',
  dropboxAgain: 'Dropbox needs you to connect again.',
  wrongAccount: 'This save belongs to {account}. Please sign in with that account.',
  http: '{where} answered with an error ({status}). Try again later.',
  offline:
    'No connection to {where}. Your changes stay here and are saved when you are back online.',
  conflict: 'Another device saved at the same moment. Try again.',
  storage: 'This browser blocks site storage, so Dropbox cannot be connected here.',
  denied: 'Dropbox access was not allowed, so nothing was connected.',
  dropboxUnfinished: 'Dropbox did not finish connecting.',
  foreign: 'That Dropbox answer does not belong to this browser. Connect again from here.',
  expired: 'That Dropbox sign-in took too long. Connect again.',
  unreadable: 'The save in your {where} is damaged. Remove {file} there to start a new one.',
  tooBig: 'Your save is too large for the cloud ({size}). Remove some of it and try again.',
  missing: 'That save is no longer in your {where}.',
  failed: 'Saving to the cloud failed. Try again.',
};

/** The English text of a code, with {name} placeholders filled from `params`. */
export function cloudMessage(code: CloudCode, params: CloudParams = {}): string {
  return CLOUD_MESSAGES[code].replace(/\{(\w+)\}/g, (whole, key: string) =>
    params[key] === undefined ? whole : String(params[key]),
  );
}

export class CloudError extends Error {
  readonly code: CloudCode;
  readonly params: CloudParams;
  /** The provider wants the visitor to sign in again. */
  readonly auth: boolean;
  constructor(
    code: CloudCode,
    { auth = false, params = {} }: { auth?: boolean; params?: CloudParams } = {},
  ) {
    super(cloudMessage(code, params));
    this.name = 'CloudError';
    this.code = code;
    this.params = params;
    this.auth = auth;
  }
}
