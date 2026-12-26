import { afterEach, expect, it, vi } from 'vitest';

// Load the actual insert spec and profile, stopping at the first fixture boundary.
const { register, identity, install } = vi.hoisted(() => ({
  register: Object.assign(vi.fn(), { use: vi.fn(), skip: vi.fn() }),
  identity: vi.fn().mockRejectedValue(new Error('identity reached')),
  install: vi.fn().mockRejectedValue(new Error('fixture reached')),
}));
vi.mock('../e2e-tests/fixtures/mixpanel-test.js', () => ({ test: register }));
vi.mock('../e2e-tests/utils/page-creator.js', () => ({
  PageCreator: class { forgeIdentity = identity; },
}));
vi.mock('../e2e-tests/fixtures/lite-welcome.js', () => ({ installWelcomeFixture: install }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.resetModules();
});

async function run(app?: string, local?: string) {
  vi.stubEnv('APP', app);
  vi.stubEnv('E2E_LITE_WELCOME_LOCAL_ORIGIN', local);
  await import('../e2e-tests/tests/insert/targeted-survey.spec');
  expect(register).toHaveBeenCalledOnce();
  if (register.skip.mock.calls.some(([skip]) => skip)) return 'skipped';
  return register.mock.calls[0][2]({ page: {}, context: {} });
}

it.each(['zenuml-lite@prod', 'zenuml-full@prod', 'diagramly@prod', 'diagramly@stg', 'asyncapi@stg'])(
  'skips %s before fixture setup', async (app) => {
    await expect(run(app)).resolves.toBe('skipped');
    expect(identity).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
  },
);

it.each(['zenuml-lite@dev', 'zenuml-lite@stg', 'zenuml-full@stg'])(
  'runs the isolated survey on %s', async (app) => {
    await expect(run(app)).rejects.toThrow('identity reached');
    expect(identity).toHaveBeenCalledOnce();
  },
);

it.each(['http://localhost:8080', 'http://127.0.0.1:8080'])('runs locally on %s', async (origin) => {
  vi.stubEnv('PRODUCT_TYPE', 'lite');
  await expect(run(undefined, origin)).rejects.toThrow('fixture reached');
  expect(install).toHaveBeenCalledOnce();
  expect(identity).not.toHaveBeenCalled();
});

it.each([undefined, 'https://untrusted.invalid'])('rejects unlisted hosts with local override %s', async (local) => {
  vi.stubEnv('PRODUCT_TYPE', 'full');
  vi.stubEnv('IS_FORGE', 'true');
  vi.stubEnv('ZENUML_DOMAIN', 'untrusted.invalid');
  await expect(run(undefined, local)).rejects.toThrow('Survey fixture requires an isolated test site');
  expect(identity).not.toHaveBeenCalled();
  expect(install).not.toHaveBeenCalled();
});
