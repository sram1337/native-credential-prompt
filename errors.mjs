const messages = new Map(
  Object.entries({
    options: 'Invalid service, application, options or verifier.',
    busy: 'A sign-in operation is already in progress.',
    unavailable: 'The requested prompt is unavailable in this session.',
    cancelled: 'Sign-in cancelled.',
    input: 'Invalid username or password format.',
    failed: 'The credential prompt failed.',
    verification: 'The application could not verify sign-in.',
    storage:
      'The OS credential store operation failed. Check the optional keyring dependency and storage access.',
  }),
);

// Never include an exception, native error, configuration value or user input in a diagnostic.
export class PromptError extends Error {
  constructor(code) {
    super(messages.get(code) ?? messages.get('failed'));
    this.name = 'PromptError';
    this.code = messages.has(code) ? code : 'failed';
  }
}
