import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { LightMyRequestResponse } from "fastify";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { User } from "../src/generated/prisma/client.js";
import { createTestApp, logIn } from "./support/app.js";
import { createUser, truncateAll } from "./support/db.js";

const EMAIL = 'email@example.com';
const PASSWORD = 'correct-password-12345';
const LOGOUT_URL = '/api/v1/users/logout';
const UNAUTHORIZED_BODY = '{"error":"You need to sign in or sign up before continuing."}';

function secretKeyBase(): string {
  const secret = process.env['SECRET_KEY_BASE'];
  if (secret === undefined) throw new Error('SECRET_KEY_BASE is not set for the tests');
  return secret;
}

function encodePart(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

// Builds a JWT by hand with node:crypto, never with the app's token code, so the guard is not
// tested against itself. `algorithm` is the HMAC digest used for the signature.
function signToken(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  { secret = secretKeyBase(), algorithm = 'sha256' }: { secret?: string, algorithm?: 'sha256' | 'sha512' } = {}
): string {
  const signingInput = `${encodePart(header)}.${encodePart(payload)}`;
  const signature = createHmac(algorithm, secret).update(signingInput).digest('base64url');
  return `${signingInput}.${signature}`;
}

// The claims Rails puts in its tokens (step 1 of the auth-port tutorial), for this user's
// current jti, issued now and valid for 24 hours. Overrides replace single claims.
function railsClaims(user: User, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const iat = Math.floor(Date.now() / 1000);
  return { jti: user.jti, sub: String(user.id), scp: 'user', aud: null, iat, exp: iat + 86_400, ...overrides };
}

// Build decision (a): every 401 from the guard is the same JSON body, whatever the reason.
function expectUnauthorized(response: LightMyRequestResponse): void {
  expect(response.statusCode).toBe(401);
  expect(response.body).toBe(UNAUTHORIZED_BODY);
  expect(response.headers['content-type']).toMatch(/^application\/json(;|$)/);
}

describe('DELETE /api/v1/users/logout', () => {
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
    await createUser(prisma, {email: EMAIL, password: PASSWORD});
  });

  // Logs in through the real endpoint, then reloads the user so `user.jti` is the token's jti.
  async function logInAndReload(): Promise<string> {
    const token = await logIn(app, {email: EMAIL, password: PASSWORD});
    user = await prisma.user.findUniqueOrThrow({where: {email: EMAIL}});
    return token;
  }

  function logOut(authorization?: string, accept?: string): Promise<LightMyRequestResponse> {
    const headers: Record<string, string> = {};
    if (authorization !== undefined) headers['authorization'] = authorization;
    if (accept !== undefined) headers['accept'] = accept;
    return app.inject({ method: 'DELETE', url: LOGOUT_URL, headers });
  }

  it('refuses a request with no Authorization header', async () => {
    const response = await logOut();

    expectUnauthorized(response);
  });

  it('refuses a bearer value that is not a token, with the same JSON body whatever Accept says', async () => {
    const response = await logOut('Bearer not-a-token', 'application/json, text/plain, */*');

    expectUnauthorized(response);
  });

  it('refuses a good token without the Bearer prefix', async () => {
    const token = await logInAndReload();

    const response = await logOut(token);

    expectUnauthorized(response);
  });

  it('refuses a good token with a lowercase bearer scheme, as Rails does', async () => {
    const token = await logInAndReload();

    const response = await logOut(`bearer ${token}`);

    expectUnauthorized(response);
  });

  it('logs out with a good token: 204, empty body, and the jti rotated', async () => {
    const token = await logInAndReload();

    const response = await logOut(`Bearer ${token}`);

    expect(response.statusCode).toBe(204);
    expect(response.body).toBe('');
    const reloadedUser = await prisma.user.findUniqueOrThrow({where: {id: user.id}});
    expect(reloadedUser.jti).not.toBe(user.jti);
  });

  it('refuses the same token after it has logged out', async () => {
    const token = await logInAndReload();
    await logOut(`Bearer ${token}`);

    const response = await logOut(`Bearer ${token}`);

    expectUnauthorized(response);
  });

  it('refuses a token for this user signed HS512 with the right secret', async () => {
    await logInAndReload();
    const token = signToken({alg: 'HS512', typ: 'JWT'}, railsClaims(user), {algorithm: 'sha512'});

    const response = await logOut(`Bearer ${token}`);

    expectUnauthorized(response);
  });

  it('refuses a token with alg none and no signature', async () => {
    await logInAndReload();
    const token = `${encodePart({alg: 'none', typ: 'JWT'})}.${encodePart(railsClaims(user))}.`;

    const response = await logOut(`Bearer ${token}`);

    expectUnauthorized(response);
  });

  it('refuses a token signed with another secret', async () => {
    await logInAndReload();
    const token = signToken({alg: 'HS256'}, railsClaims(user), {secret: 'another-secret-that-is-not-secret-key-base'});

    const response = await logOut(`Bearer ${token}`);

    expectUnauthorized(response);
  });

  it('refuses an expired token with the right signature', async () => {
    await logInAndReload();
    const now = Math.floor(Date.now() / 1000);
    const token = signToken({alg: 'HS256'}, railsClaims(user, {iat: now - 2 * 86_400, exp: now - 86_400}));

    const response = await logOut(`Bearer ${token}`);

    expectUnauthorized(response);
  });

  it("refuses a token with the right signature for a user who doesn't exist", async () => {
    await logInAndReload();
    const token = signToken({alg: 'HS256'}, railsClaims(user, {sub: String(user.id + 1000n)}));

    const response = await logOut(`Bearer ${token}`);

    expectUnauthorized(response);
  });

  it('refuses a token with the right signature and a sub that is not an id, without a 500', async () => {
    await logInAndReload();
    const token = signToken({alg: 'HS256'}, railsClaims(user, {sub: 'abc'}));

    const response = await logOut(`Bearer ${token}`);

    expectUnauthorized(response);
  });

  it('refuses a token whose jti a later login replaced', async () => {
    const firstToken = await logIn(app, {email: EMAIL, password: PASSWORD});
    await logInAndReload();

    const response = await logOut(`Bearer ${firstToken}`);

    expectUnauthorized(response);
  });

  // The "Node accepts Rails' tokens" direction: header {"alg":"HS256"} with no typ, as Rails signs.
  it("logs out with a token shaped like Rails' (no typ), signed with SECRET_KEY_BASE", async () => {
    await logInAndReload();
    const token = signToken({alg: 'HS256'}, railsClaims(user));

    const response = await logOut(`Bearer ${token}`);

    expect(response.statusCode).toBe(204);
  });

  // Build decision l: the guard checks scp and aud as warden-jwt_auth does, with no JWT-Aud
  // header, so aud must be null or absent.
  async function reloadedJti(): Promise<string> {
    const reloadedUser = await prisma.user.findUniqueOrThrow({where: {id: user.id}});
    return reloadedUser.jti;
  }

  function railsClaimsWithout(key: string): Record<string, unknown> {
    return Object.fromEntries(Object.entries(railsClaims(user)).filter(([name]) => name !== key));
  }

  it('refuses a token with the right signature and scp "admin", leaving the jti unchanged', async () => {
    await logInAndReload();
    const token = signToken({alg: 'HS256'}, railsClaims(user, {scp: 'admin'}));

    const response = await logOut(`Bearer ${token}`);

    expectUnauthorized(response);
    expect(await reloadedJti()).toBe(user.jti);
  });

  it('refuses a token with the right signature and no scp, leaving the jti unchanged', async () => {
    await logInAndReload();
    const token = signToken({alg: 'HS256'}, railsClaimsWithout('scp'));

    const response = await logOut(`Bearer ${token}`);

    expectUnauthorized(response);
    expect(await reloadedJti()).toBe(user.jti);
  });

  it('refuses a token with the right signature and aud "x", leaving the jti unchanged', async () => {
    await logInAndReload();
    const token = signToken({alg: 'HS256'}, railsClaims(user, {aud: 'x'}));

    const response = await logOut(`Bearer ${token}`);

    expectUnauthorized(response);
    expect(await reloadedJti()).toBe(user.jti);
  });

  it('logs out with a token with no aud claim at all, as Rails does: 204 and the jti rotated', async () => {
    await logInAndReload();
    const token = signToken({alg: 'HS256'}, railsClaimsWithout('aud'));

    const response = await logOut(`Bearer ${token}`);

    expect(response.statusCode).toBe(204);
    expect(await reloadedJti()).not.toBe(user.jti);
  });
});

// @Public(): the routes that need no token still answer without one.
describe('public routes', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaService;

  // A fresh app per test: the login throttle counts in memory, per app, so a shared app would
  // carry one test's login attempts into the next.
  beforeEach(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });
  afterEach(() => app.close());

  beforeEach(() => truncateAll(prisma));

  it('still answers GET /health with 200 and no Authorization header', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
  });

  it('still logs in with no Authorization header', async () => {
    await createUser(prisma, {email: EMAIL, password: PASSWORD});

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: EMAIL, password: PASSWORD}}
    });

    expect(response.statusCode).toBe(200);
    expect(typeof response.json<{ token: unknown }>().token).toBe('string');
  });
});
