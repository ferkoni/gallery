import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { createTestApp } from "./support/app.js";
import { createUser, truncateAll } from "./support/db.js";

const EMAIL = 'email@example.com';
const PASSWORD = 'correct-password-12345';

// Rails' rack-attack login throttles (gallery-api/config/initializers/rack_attack.rb), ported from
// gallery-api/spec/requests/rack_attack_spec.rb: 5 attempts a minute per IP, 10 per email.
describe('the login throttle', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaService;

  // A fresh app per test: the throttle counts in memory, per app.
  beforeEach(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    await truncateAll(prisma);
  });
  afterEach(() => app.close());

  // A login with a wrong password, from the given IP.
  function attempt({ email = EMAIL, ip = '203.0.113.1' }: { email?: unknown; ip?: string } = {}) {
    return app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email, password: 'wrong-password'}},
      remoteAddress: ip,
    });
  }

  it('allows five attempts a minute from one IP and throttles the sixth', async () => {
    for (let i = 1; i <= 5; i++) {
      const response = await attempt({email: `someone-${String(i)}@example.com`});
      expect(response.statusCode).toBe(401);
    }

    const sixth = await attempt({email: 'someone-else@example.com'});
    expect(sixth.statusCode).toBe(429);
  });

  it('allows ten attempts a minute on one email across IPs and throttles the eleventh', async () => {
    await createUser(prisma, {email: EMAIL, password: PASSWORD});
    for (let i = 1; i <= 10; i++) {
      const response = await attempt({ip: `203.0.113.${String(i)}`});
      expect(response.statusCode).toBe(401);
    }

    const eleventh = await attempt({ip: '198.51.100.1'});
    expect(eleventh.statusCode).toBe(429);
  });

  it('counts the email however it is cased or padded', async () => {
    await createUser(prisma, {email: EMAIL, password: PASSWORD});
    for (let i = 1; i <= 10; i++) {
      await attempt({ip: `203.0.113.${String(i)}`});
    }

    const eleventh = await attempt({email: '  EMAIL@EXAMPLE.COM ', ip: '198.51.100.1'});
    expect(eleventh.statusCode).toBe(429);
  });

  // Build decision c: Rails' 429 (step 1, #22), plus a standard Retry-After, and none of the
  // library's own rate-limit headers.
  it("answers the throttled attempt with Rails' plain-text 429 and a Retry-After", async () => {
    for (let i = 1; i <= 5; i++) {
      await attempt({email: `someone-${String(i)}@example.com`});
    }

    const response = await attempt({email: 'someone-else@example.com'});

    expect(response.statusCode).toBe(429);
    expect(response.headers['content-type']).toBe('text/plain');
    expect(response.body).toBe('Retry later\n');
    const retryAfter = Number(response.headers['retry-after']);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    const rateLimitHeaders = Object.keys(response.headers)
      .filter((name) => name.startsWith('x-ratelimit-') || name.startsWith('retry-after-'));
    expect(rateLimitHeaders).toEqual([]);
  });

  // Keyed to login, not to every request from the address (rack_attack_spec.rb's last example).
  it('does not throttle other requests from an IP that is throttled on login', async () => {
    const ip = '203.0.113.1';
    await createUser(prisma, {email: EMAIL, password: PASSWORD});
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: EMAIL, password: PASSWORD}},
      remoteAddress: ip,
    });
    expect(login.statusCode).toBe(200);
    const { token } = login.json<{ token: string }>();
    for (let i = 1; i <= 4; i++) {
      await attempt({email: `someone-${String(i)}@example.com`, ip});
    }
    const throttled = await attempt({email: 'someone-else@example.com', ip});
    expect(throttled.statusCode).toBe(429);

    const health = await app.inject({ method: 'GET', url: '/health', remoteAddress: ip });
    expect(health.statusCode).toBe(200);
    const logout = await app.inject({
      method: 'DELETE',
      url: '/api/v1/users/logout',
      headers: { authorization: `Bearer ${token}` },
      remoteAddress: ip,
    });
    expect(logout.statusCode).toBe(204);
  });

  // A deliberate difference: rack-attack would probably raise on a non-string email (a 500).
  // Node skips the email throttle for it rather than keying every such request together.
  it('does not count a non-string email, and does not answer 500 for it', async () => {
    for (let i = 1; i <= 11; i++) {
      const response = await attempt({email: 5, ip: `203.0.113.${String(i)}`});
      expect(response.statusCode).toBe(401);
    }
  });
});
