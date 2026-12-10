import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { createUser, truncateAll } from "./support/db.js";
import { createTestApp } from "./support/app.js";

const EMAIL = 'email@example.com';
const PASSWORD = 'correct-password-12345';
const INVALID_CREDENTIALS = '{"errors":["Invalid email or password"]}';

// A hash Rails wrote: Ruby's bcrypt gem, Devise's production cost 12, version $2a$. Copied from
// contract/src/support/fixtures.ts (PASSWORD_DIGEST and PASSWORD), which made it with
//   bundle exec ruby -rbcrypt -e 'puts BCrypt::Password.create("contract-password-1", cost: 12)'
const DEVISE_DIGEST = '$2a$12$AmkgFHkaWPZomEbP71zB9.Ofk1NxbPPnJMCBg6KgqIMdWi6VK52G6';
const DEVISE_PASSWORD = 'contract-password-1';

describe('POST /api/v1/users/login', () => {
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

  it('refuses an empty request', async () => {
    await createUser(prisma, {email: EMAIL, password: PASSWORD});

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {}
    });

    expect(response.statusCode).toBe(401);
    expect(response.body).toBe(INVALID_CREDENTIALS);
  });

  it('refuses a wrong password', async () => {
    await createUser(prisma, {email: EMAIL, password: PASSWORD});

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: EMAIL, password: 'wrong-password'}}
    });

    expect(response.statusCode).toBe(401);
    expect(response.body).toBe(INVALID_CREDENTIALS);
  });

  it('refuses an unknown email', async () => {
    await createUser(prisma, {email: EMAIL, password: PASSWORD});

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: 'unknown@example.com', password: PASSWORD}}
    });

    expect(response.statusCode).toBe(401);
    expect(response.body).toBe(INVALID_CREDENTIALS);
  });

  it('refuses a flat body without the user key', async () => {
    await createUser(prisma, {email: EMAIL, password: PASSWORD});

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {email: EMAIL, password: PASSWORD}
    });

    expect(response.statusCode).toBe(401);
    expect(response.body).toBe(INVALID_CREDENTIALS);
  });

  it('refuses a user that is not an object', async () => {
    await createUser(prisma, {email: EMAIL, password: PASSWORD});

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: 'abc'}
    });

    expect(response.statusCode).toBe(401);
    expect(response.body).toBe(INVALID_CREDENTIALS);
  });

  it('refuses a non-string email', async () => {
    await createUser(prisma, {email: EMAIL, password: PASSWORD});

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: 1234, password: PASSWORD}}
    });

    expect(response.statusCode).toBe(401);
    expect(response.body).toBe(INVALID_CREDENTIALS);
  });

  it('refuses a non-string password', async () => {
    await createUser(prisma, {email: EMAIL, password: PASSWORD});

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: EMAIL, password: 12345}}
    });

    expect(response.statusCode).toBe(401);
    expect(response.body).toBe(INVALID_CREDENTIALS);
  });

  it('refuses a form-encoded request with the right email and password', async () => {
    await createUser(prisma, {email: EMAIL, password: PASSWORD});

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      headers: {'content-type': 'application/x-www-form-urlencoded'},
      payload: new URLSearchParams({
        'user[email]': EMAIL,
        'user[password]': PASSWORD,
      }).toString(),
    });

    expect(response.statusCode).toBe(401);
    expect(response.body).toBe(INVALID_CREDENTIALS);
  });

  it('accepts the right email and password', async () => {
    await createUser(prisma, {email: EMAIL, password: PASSWORD});

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: EMAIL, password: PASSWORD}}
    });

    expect(response.statusCode).toBe(200);
  });

  it('accepts correct email with spaces', async () => {
    await createUser(prisma, {email: EMAIL, password: PASSWORD});

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: `  ${EMAIL} `, password: PASSWORD}}
    });

    expect(response.statusCode).toBe(200);
  });

  it('accepts correct email with capitals', async () => {
    await createUser(prisma, {email: EMAIL, password: PASSWORD});

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: 'EmaIl@ExaMple.com', password: PASSWORD}}
    });

    expect(response.statusCode).toBe(200);
  });

  // Byte for byte as Rails renders it: token first, then UserSerializer's JSON:API document, with
  // the id both as data.id (a string) and in the attributes (a number), in this key order.
  it('returns the token and the user as Rails serializes it', async () => {
    const user = await createUser(prisma, {email: EMAIL, password: PASSWORD});

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: EMAIL, password: PASSWORD}}
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
    const body = response.json<{ token: unknown; user: unknown }>();
    expect(Object.keys(body)).toEqual(['token', 'user']);
    expect(typeof body.token).toBe('string');
    expect(JSON.stringify(body.user)).toBe(
      `{"data":{"id":"${String(user.id)}","type":"user",` +
      `"attributes":{"id":${String(user.id)},"email":"${EMAIL}","s3_credential_configured":false}}}`
    );
  });

  it('reports s3_credential_configured when the user has S3 credentials', async () => {
    const user = await createUser(prisma, {email: EMAIL, password: PASSWORD});
    // Login only checks that the row exists; it never decrypts these, so plain values do.
    const now = new Date();
    await prisma.s3Credential.create({
      data: {
        user_id: user.id, region: 'eu-west-1', bucket: 'a-bucket',
        access_key_id: 'an-access-key', secret_access_key: 'a-secret-key',
        created_at: now, updated_at: now
      }
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: EMAIL, password: PASSWORD}}
    });

    expect(response.statusCode).toBe(200);
    const body = response.json<{ user: { data: { attributes: { s3_credential_configured: unknown } } } }>();
    expect(body.user.data.attributes.s3_credential_configured).toBe(true);
  });

  it('updates jti value on success login', async () => {
    const user = await createUser(prisma, {email: EMAIL, password: PASSWORD});

    await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: EMAIL, password: PASSWORD}}
    });

    const reloadedUser = await prisma.user.findUniqueOrThrow({where: {id: user.id}});
    expect(user.jti).not.toEqual(reloadedUser.jti);
  });

  it('does not update jti on failed login', async () => {
    const user = await createUser(prisma, {email: EMAIL, password: PASSWORD});

    await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: 'incorrect-email@email.com', password: PASSWORD}}
    });

    const reloadedUser = await prisma.user.findUniqueOrThrow({where: {id: user.id}});
    expect(user.jti).toEqual(reloadedUser.jti);
  });

  // Rails' user.update!(jti: ...) also moves updated_at; the Prisma schema has no @updatedAt.
  it('moves updated_at on success login', async () => {
    const user = await createUser(prisma, {email: EMAIL, password: PASSWORD});

    await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: EMAIL, password: PASSWORD}}
    });

    const reloadedUser = await prisma.user.findUniqueOrThrow({where: {id: user.id}});
    expect(reloadedUser.updated_at.getTime()).toBeGreaterThan(user.updated_at.getTime());
  });

  // The user is found and bcrypt runs, so this is the case where a rotation could slip in.
  it('changes neither jti nor updated_at on a wrong password', async () => {
    const user = await createUser(prisma, {email: EMAIL, password: PASSWORD});

    await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: EMAIL, password: 'wrong-password'}}
    });

    const reloadedUser = await prisma.user.findUniqueOrThrow({where: {id: user.id}});
    expect(reloadedUser.jti).toBe(user.jti);
    expect(reloadedUser.updated_at).toEqual(user.updated_at);
  });

  // The other tests hash with Node's bcrypt at cost 4. This one proves Node verifies the hashes
  // Rails already stored, so users keep their passwords at cutover.
  it('logs in with a password hash Devise wrote', async () => {
    const now = new Date();
    await prisma.user.create({
      data: {
        email: EMAIL, encrypted_password: DEVISE_DIGEST, jti: randomUUID(),
        created_at: now, updated_at: now
      }
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/users/login',
      payload: {user: {email: EMAIL, password: DEVISE_PASSWORD}}
    });

    expect(response.statusCode).toBe(200);
  });
});
