import { RetentionService } from './retention.service';

describe('RetentionService', () => {
  function serviceWith(env: Record<string, string | undefined>) {
    const config = { get: (key: string) => env[key] } as any;
    return new RetentionService({} as any, {} as any, config);
  }

  it('uses the defaults when nothing is set', () => {
    expect(serviceWith({}).days()).toEqual({ location: 90, selfie: 180, keys: 7 });
  });

  it('reads whole days from the environment and ignores nonsense', () => {
    const days = serviceWith({
      RETENTION_LOCATION_DAYS: '30',
      RETENTION_SELFIE_DAYS: 'soon',
      RETENTION_KEYS_DAYS: '0',
    }).days();
    expect(days).toEqual({ location: 30, selfie: 180, keys: 7 });
  });

  it('never runs twice at the same time', async () => {
    const service = serviceWith({});
    let calls = 0;
    jest.spyOn(service, 'deleteOldData').mockImplementation(async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return { locationPings: 0, idempotencyKeys: 0, refreshTokens: 0, selfies: 0 };
    });
    const [first, second] = await Promise.all([service.run(), service.run()]);
    expect(first).toBeDefined();
    expect(second).toBeUndefined();
    expect(calls).toBe(1);
  });
});
