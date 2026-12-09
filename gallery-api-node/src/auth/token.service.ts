import { Injectable } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import type { User } from "../generated/prisma/client.js";

const ONE_DAY_IN_SECONDS = 86_400;

// Mints the token devise-jwt would: the same claims, HS256, signed with SECRET_KEY_BASE, so Rails
// accepts Node's tokens. jsonwebtoken adds "typ":"JWT" to the header; Rails accepts that too.
@Injectable()
export class TokenService {
  constructor(private readonly jwt: JwtService) {}

  // Pass the user as the login just saved it: the token carries its current jti.
  issue(user: Pick<User, 'id' | 'jti'>): Promise<string> {
    // exp is set here, so never pass expiresIn too (jsonwebtoken throws), and never noTimestamp
    // (it drops iat, which only the tests would notice).
    const iat = Math.floor(Date.now() / 1000);
    return this.jwt.signAsync({
      jti: user.jti,
      sub: String(user.id),
      scp: 'user',
      aud: null,
      iat,
      exp: iat + ONE_DAY_IN_SECONDS,
    });
  }
}
