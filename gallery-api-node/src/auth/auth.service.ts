import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";
import bcrypt from "bcrypt";
import { UserWithS3Credential } from "../users/user.mapper.js";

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

    return user;
  }
}

export function invalidCredentials(): UnauthorizedException {
  return new UnauthorizedException({errors: ['Invalid email or password']});
}