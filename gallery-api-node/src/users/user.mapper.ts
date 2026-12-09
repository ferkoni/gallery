import { Prisma } from "../generated/prisma/client.js";

export interface UserJson {
  data: {
    id: string;
    type: 'user';
    attributes: {
      id: number; email: string; s3_credential_configured: boolean
    };
  };
}

export type UserWithS3Credential = Prisma.UserGetPayload<{ include: {s3_credential: true} }>

export function toUserJson(user: UserWithS3Credential): UserJson {
  return {
    data: {
      id: user.id.toString(),
      type: 'user',
      attributes: {
        id: Number(user.id),
        email: user.email,
        s3_credential_configured: user.s3_credential !== null
      }
    }
  };
}