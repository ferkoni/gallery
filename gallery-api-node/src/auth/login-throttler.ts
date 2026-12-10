import { ExecutionContext } from "@nestjs/common";
import { z } from "zod";
import type { ThrottlerModuleOptions } from "@nestjs/throttler";

const ONE_MINUTE = 60_000;
const loginBodyEmail = z.object({ user: z.object({ email: z.string() }) });

// The email login-email counts under, trimmed and lowercased as rack-attack keys it, or undefined
// when the body has no string email: those requests skip the email throttle rather than share one
// key, and .trim() never runs on a non-string (which would be a 500).
function loginEmail(context: ExecutionContext): string | undefined {
  const body: unknown = context.switchToHttp().getRequest<{ body?: unknown }>().body;
  const parsed = loginBodyEmail.safeParse(body);

  return parsed.success ? parsed.data.user.email.trim().toLowerCase() : undefined;
}

export const loginThrottlerOptions: ThrottlerModuleOptions = {
  setHeaders: false,
  throttlers: [
    { name: 'login-ip', limit: 5, ttl: ONE_MINUTE },
    {
      name: 'login-email',
      limit: 10,
      ttl: ONE_MINUTE,
      skipIf: (context) => loginEmail(context) === undefined,
      getTracker: (_req, context) => {
        const email = loginEmail(context);
        if (email === undefined) throw new Error('login-email tracker called without an email');
        return email;
      }
    }
  ]
};
