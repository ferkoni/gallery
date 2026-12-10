import type { ThrottlerModuleOptions } from "@nestjs/throttler";

const ONE_MINUTE = 60_000;

export const loginThrottlerOptions: ThrottlerModuleOptions = {
  throttlers: [
    { name: 'login-ip', limit: 5, ttl: ONE_MINUTE },
  ]
};
