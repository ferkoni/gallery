import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node signs and verifies login tokens with Rails' secret_key_base, so it must not start without
// it. @nestjs/config reads the environment when AppModule is imported, so each case sets the
// variable first, then imports a fresh copy.
describe('boot config', () => {
  const NAMES = ['SECRET_KEY_BASE', 'DATABASE_URL', 'PORT'] as const;
  const original = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));

  afterEach(() => {
    for (const name of NAMES) {
      // Assigning undefined would store the string "undefined".
      if (original[name] === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = original[name];
    }
  });

  async function compileAppModule(): Promise<unknown> {
    vi.resetModules();
    const { AppModule } = await import('../src/app.module.js');
    return Test.createTestingModule({ imports: [AppModule] }).compile();
  }

  it('refuses to start when SECRET_KEY_BASE is not set', async () => {
    delete process.env['SECRET_KEY_BASE'];

    await expect(compileAppModule()).rejects.toThrow(/SECRET_KEY_BASE/);
  });

  it('refuses to start when SECRET_KEY_BASE is empty, as in .env.example', async () => {
    process.env['SECRET_KEY_BASE'] = '';

    await expect(compileAppModule()).rejects.toThrow(/SECRET_KEY_BASE/);
  });

  it('refuses to start when DATABASE_URL is not set', async () => {
    delete process.env['DATABASE_URL'];

    await expect(compileAppModule()).rejects.toThrow(/DATABASE_URL/);
  });

  it('refuses to start when DATABASE_URL is not a URL', async () => {
    process.env['DATABASE_URL'] = 'not-a-url';

    await expect(compileAppModule()).rejects.toThrow(/DATABASE_URL/);
  });

  it('refuses to start when PORT is not a number', async () => {
    process.env['PORT'] = 'abc';

    await expect(compileAppModule()).rejects.toThrow(/PORT/);
  });
});
