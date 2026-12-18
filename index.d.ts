export type Provider = 'windows' | 'macos' | 'gnome' | 'kde' | 'gtk' | 'terminal';

export interface Identity {
  /** A fixed name chosen by the application, not remote content. */
  readonly application: string;
  /** A bare service hostname, e.g. "accounts.example.org". */
  readonly service: string;
}

export type PromptOptions = Identity & {
  /** Only save after the application verifier returns true. Requires @napi-rs/keyring. */
  readonly remember?: boolean;
} & (
    | { readonly mode?: 'desktop'; readonly allowToolkitFallback?: boolean }
    | { readonly mode: 'terminal'; readonly allowToolkitFallback?: false }
  );

export type Verify = (
  input: Readonly<{
    username: string;
    password: string;
  }>,
) => boolean | Promise<boolean>;

export type PromptResult = Readonly<{
  provider: Provider;
  status: 'accepted' | 'rejected' | 'cancelled';
}>;
export type SavedResult = Readonly<{
  provider: 'keyring';
  status: 'accepted' | 'rejected' | 'missing';
}>;

export type ErrorCode =
  | 'options'
  | 'input'
  | 'busy'
  | 'unavailable'
  | 'failed'
  | 'verification'
  | 'storage'
  | 'cancelled';

export class PromptError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode);
}

/** Show a user-initiated prompt. Native desktop UI blocks the main thread while open. */
export function promptCredentials(options: PromptOptions, verify: Verify): Promise<PromptResult>;
/** Check a previously saved sign-in. Never opens the library's entry form. */
export function verifySaved(identity: Identity, verify: Verify): Promise<SavedResult>;
/** Remove this local entry. Returns false if it was absent. */
export function forgetSaved(identity: Identity): Promise<boolean>;
