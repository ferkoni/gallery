import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { User } from "../src/generated/prisma/client.js";
import { createTestApp, logIn } from "./support/app.js";
import { createUser, truncateAll } from "./support/db.js";

const EMAIL = 'email@example.com';
const PASSWORD = 'correct-password-12345';

// Decodes one base64url part of a JWT (header or payload) without verifying it.
function decodePart(part: string | undefined): unknown {
  if (part === undefined) throw new Error('the token has no such part');
  return JSON.parse(Buffer.from(part, 'base64url').toString());
}

// The claims, as an object to read fields from. The tests check every field they read.
function decodeClaims(part: string | undefined): Record<string, unknown> {
  return decodePart(part) as Record<string, unknown>;
}

// What Rails emits (step 1 of the auth-port tutorial):
//   header:  {"alg":"HS256"}            Node's jsonwebtoken adds "typ":"JWT"; Rails accepts it.
//   payload: {"jti":"<users.jti>","sub":"42","scp":"user","aud":null,"iat":<now>,"exp":<now + 86400>}
// Every check decodes the token itself and verifies the signature with node:crypto, never with
// the app's own token code, so the app is not tested against itself.
describe('the login token', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaService;
  let user: User;

  // A fresh app per test: the login throttle counts in memory, per app, so a shared app would
  // carry one test's login attempts into the next.
  beforeEach(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });
  afterEach(() => app.close());

  beforeEach(async () => {
    await truncateAll(prisma);
    user = await createUser(prisma, {email: EMAIL, password: PASSWORD});
  });

  // Logs in and returns the token's three parts: header, payload, signature.
  async function logInForParts(): Promise<string[]> {
    const token = await logIn(app, {email: EMAIL, password: PASSWORD});
    const parts = token.split('.');
    expect(parts).toHaveLength(3);
    return parts;
  }

  it('has an HS256 JWT header', async () => {
    const [header] = await logInForParts();

    expect(decodePart(header)).toEqual({ alg: 'HS256', typ: 'JWT' });
  });

  it('carries exactly the claims Rails puts in its tokens', async () => {
    const [, payload] = await logInForParts();

    expect(Object.keys(decodeClaims(payload)).sort()).toEqual(['aud', 'exp', 'iat', 'jti', 'scp', 'sub']);
  });

  it("names the user as Rails does: sub is the id as a string, scp is 'user', aud is null", async () => {
    const [, payload] = await logInForParts();
    const claims = decodeClaims(payload);

    expect(claims['sub']).toBe(String(user.id));
    expect(claims['scp']).toBe('user');
    expect(claims['aud']).toBeNull();
  });

  it('carries the jti the login just wrote, not the one before it', async () => {
    const [, payload] = await logInForParts();
    const claims = decodeClaims(payload);

    const reloadedUser = await prisma.user.findUniqueOrThrow({where: {id: user.id}});
    expect(claims['jti']).toBe(reloadedUser.jti);
    expect(claims['jti']).not.toBe(user.jti);
  });

  it('is issued now and expires 24 hours later', async () => {
    const before = Math.floor(Date.now() / 1000);
    const [, payload] = await logInForParts();
    const after = Math.floor(Date.now() / 1000);
    const claims = decodeClaims(payload);

    expect(Number.isInteger(claims['iat'])).toBe(true);
    expect(claims['iat']).toBeGreaterThanOrEqual(before);
    expect(claims['iat']).toBeLessThanOrEqual(after);
    expect(claims['exp']).toBe(Number(claims['iat']) + 86_400);
  });

  it('is signed with SECRET_KEY_BASE using HMAC-SHA256, so Rails accepts it', async () => {
    const secret = process.env['SECRET_KEY_BASE'];
    if (secret === undefined) throw new Error('SECRET_KEY_BASE is not set for the tests');
    const [header, payload, signature] = await logInForParts();

    const expected = createHmac('sha256', secret).update(`${String(header)}.${String(payload)}`).digest('base64url');
    expect(signature).toBe(expected);
  });
});
