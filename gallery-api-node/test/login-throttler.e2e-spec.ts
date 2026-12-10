import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { createTestApp } from "./support/app.js";
import { truncateAll } from "./support/db.js";

const EMAIL = 'email@example.com';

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
});
