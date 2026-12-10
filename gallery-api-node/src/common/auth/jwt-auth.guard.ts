import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JsonWebTokenError, JwtService } from "@nestjs/jwt";
import { PrismaService } from "../../prisma/prisma.service.js";
import { IS_PUBLIC } from "./public.decorator.js";
import type { AuthenticatedRequest } from "./current-user.decorator.js";

const BEARER = 'Bearer ';

// Build decision (a): one 401 body for every reason, whatever Accept says.
function unauthorized(): UnauthorizedException {
  return new UnauthorizedException({ error: 'You need to sign in or sign up before continuing.' });
}

// Rails' before_action :authenticate_user! in BaseApi, for every route not marked @Public().
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) return true;

    const request = context.switchToHttp().getRequest<
      AuthenticatedRequest & { headers: Record<string, string | string[] | undefined> }
    >();

    // Exactly "Bearer <token>": Rails refuses a lowercase scheme too.
    const authorization = request.headers['authorization'];
    if (typeof authorization !== 'string' || !authorization.startsWith(BEARER)) throw unauthorized();
    const token = authorization.slice(BEARER.length);

    // JwtModule's verifyOptions pin HS256, so alg none and HS512 fail here. Only jsonwebtoken's own
    // errors (bad signature, malformed, expired, not yet valid) mean a bad token; anything else is
    // a real error and propagates.
    let claims: { sub?: unknown; jti?: unknown; scp?: unknown; aud?: unknown };
    try {
      claims = await this.jwt.verifyAsync<typeof claims>(token);
    } catch (error) {
      if (error instanceof JsonWebTokenError) throw unauthorized();
      throw error;
    }

    // Build decision l, warden-jwt_auth's check_valid_claims: scp must be the user scope, and aud
    // must equal the JWT-Aud header, which nothing sends, so null or absent.
    if (claims.scp !== 'user' || (claims.aud ?? null) !== null) throw unauthorized();

    // BigInt('abc') throws a SyntaxError, which would be a 500.
    if (typeof claims.sub !== 'string' || !/^\d+$/.test(claims.sub)) throw unauthorized();

    // devise-jwt's JTIMatcher: a token is revoked once the user's jti has moved on.
    const user = await this.prisma.user.findUnique({ where: { id: BigInt(claims.sub) } });
    if (user === null || user.jti !== claims.jti) throw unauthorized();

    request.user = user;
    return true;
  }
}
