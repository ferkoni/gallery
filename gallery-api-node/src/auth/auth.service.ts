import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";
import bcrypt from "bcrypt";
import { UserWithS3Credential } from "../users/user.mapper.js";
import { randomUUID } from "node:crypto";

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {
  }

  async login(email: string, password: string): Promise<UserWithS3Credential> {
    const user = await this.prisma.user.findUnique({
      where: {email: email},
      include: { s3_credential: true }
    });

    if (!user || !(await bcrypt.compare(password, user.encrypted_password))) {
      throw invalidCredentials();
    }

    return this.rotateJti(user.id);
  }

  // Revokes every token the user holds, as Rails' user.update!(jti: SecureRandom.uuid) does on
  // login and logout. Returns the saved user, so a new token carries the new jti.
  rotateJti(id: bigint): Promise<UserWithS3Credential> {
    return this.prisma.user.update({
      where: {id},
      data: { jti: randomUUID(), updated_at: new Date() },
      include: { s3_credential: true }
    });
  }
}

export function invalidCredentials(): UnauthorizedException {
  return new UnauthorizedException({errors: ['Invalid email or password']});
}