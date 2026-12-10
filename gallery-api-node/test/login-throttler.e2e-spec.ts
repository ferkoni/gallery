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

  // A deliberate difference: rack-attack would probably raise on a non-string email (a 500).
  // Node skips the email throttle for it rather than keying every such request together.
  it('does not count a non-string email, and does not answer 500 for it', async () => {
    for (let i = 1; i <= 11; i++) {
      const response = await attempt({email: 5, ip: `203.0.113.${String(i)}`});
      expect(response.statusCode).toBe(401);
    }
  });
});
