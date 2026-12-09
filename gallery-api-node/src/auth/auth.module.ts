import { Module } from '@nestjs/common';
import { ConfigService } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import type { Env } from "../config/env.schema.js";
import { UsersController } from "./users.controller.js";
import { AuthService } from "./auth.service.js";
import { TokenService } from "./token.service.js";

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
  ],
  controllers: [UsersController],
  providers: [AuthService, TokenService]
})
export class AuthModule {}
