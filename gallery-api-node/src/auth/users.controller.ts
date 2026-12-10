import { Body, Controller, Delete, HttpCode, Post, UseFilters, UseGuards } from "@nestjs/common";
import { Public } from "../common/auth/public.decorator.js";
import { CurrentUser } from "../common/auth/current-user.decorator.js";
import type { User } from "../generated/prisma/client.js";
import { AuthService, invalidCredentials } from "./auth.service.js";
import { TokenService } from "./token.service.js";
import { toUserJson, UserJson } from "../users/user.mapper.js";
import { LoginThrottlerGuard } from "./login-throttler.guard.js";
import { LoginThrottlerFilter } from "./login-throttler.filter.js";

interface LoginBody {
  user?: {email?: unknown; password?: unknown};
}

export interface LoginResponse {
  token: string;
  user: UserJson;
}

@Controller('users')
export class UsersController {

  constructor(private readonly auth: AuthService, private readonly tokens: TokenService) {}

  @Public()
  @UseGuards(LoginThrottlerGuard)
  @UseFilters(LoginThrottlerFilter)
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: LoginBody | null): Promise<LoginResponse> {
    const email = body?.user?.email;
    const password = body?.user?.password;
    if (typeof email !== 'string' || typeof password !== 'string') throw invalidCredentials();

    const user = await this.auth.login(email.trim().toLowerCase(), password);
    const token = await this.tokens.issue(user);
    return { token, user: toUserJson(user) };
  }

  @Delete('logout')
  @HttpCode(204)
  async logout(@CurrentUser() user: User): Promise<void> {
    await this.auth.rotateJti(user.id);
  }
}
