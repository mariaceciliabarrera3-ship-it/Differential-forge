import { invoke } from '@forge/bridge';

/**
 * Calls a resolver function. Every resolver returns `{ ok: true, view }` or
 * `{ ok: false, error: { code, message } }`; a failure of the bridge itself is
 * turned into the same shape, so the interface has one error path.
 */
export async function call(action, payload) {
  try {
    return await invoke(action, payload);
  } catch (error) {
    const message = error && error.message ? error.message : 'The app could not be reached. Try again.';
    return { ok: false, error: { code: 'INVOKE_FAILED', message } };
  }
}
