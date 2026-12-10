import { Module } from '@nestjs/common';
import { APP_GUARD } from "@nestjs/core";
import { ConfigService } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import type { Env } from "../config/env.schema.js";
import { UsersController } from "./users.controller.js";
import { AuthService } from "./auth.service.js";
import { TokenService } from "./token.service.js";
import { JwtAuthGuard } from "../common/auth/jwt-auth.guard.js";
import { ThrottlerModule } from "@nestjs/throttler";
import { loginThrottlerOptions } from "./login-throttler.js";

@Module({
  imports: [
    // Rails' secret_key_base and HS256 only, for signing and for verifying.
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('SECRET_KEY_BASE', { infer: true }),
        signOptions: { algorithm: 'HS256' },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
    ThrottlerModule.forRoot(loginThrottlerOptions),
  ],
  controllers: [UsersController],
  providers: [
    AuthService,
    TokenService,
    // Every route needs a token unless it is marked @Public().
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ]
})
export class AuthModule {}
