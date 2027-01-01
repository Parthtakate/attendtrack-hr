import { checkJwtSecrets } from './jwt-secrets';

describe('checkJwtSecrets', () => {
  const good = { JWT_ACCESS_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'b'.repeat(32) };

  it('accepts two different long secrets and changes nothing', () => {
    const env = { ...good, PORT: '3000' };
    expect(checkJwtSecrets(env)).toBe(env);
  });

  it.each(['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'])('refuses a bad %s', (name) => {
    const bad = [undefined, '', ' '.repeat(40), 'x'.repeat(31), 'dev-secret-that-is-long-enough-to-pass'];
    for (const value of bad) {
      expect(() => checkJwtSecrets({ ...good, [name]: value })).toThrow(name);
    }
  });

  it('refuses the same secret for both', () => {
    expect(() =>
      checkJwtSecrets({ ...good, JWT_REFRESH_SECRET: good.JWT_ACCESS_SECRET }),
    ).toThrow('must be different');
  });

  it('does not show the secret in the message', () => {
    expect(() => checkJwtSecrets({ ...good, JWT_ACCESS_SECRET: 'my-short-one' })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('my-short-one') }),
    );
  });
});
