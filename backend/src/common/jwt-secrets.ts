const NAMES = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
const MIN_LENGTH = 32;

/** Stops the server at the start, because a known secret lets anyone sign in as admin. */
export function checkJwtSecrets(env: Record<string, unknown>): Record<string, unknown> {
  for (const name of NAMES) {
    const secret = String(env[name] ?? '').trim();
    if (secret.length < MIN_LENGTH) {
      throw new Error(`${name} is missing or shorter than ${MIN_LENGTH} characters`);
    }
    // The example values of earlier versions.
    if (secret.startsWith('dev-')) {
      throw new Error(`${name} is an example value. Set a random one`);
    }
  }
  if (env[NAMES[0]] === env[NAMES[1]]) {
    throw new Error(`${NAMES.join(' and ')} must be different`);
  }
  return env;
}
