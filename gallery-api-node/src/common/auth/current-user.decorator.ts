import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import type { User } from "../../generated/prisma/client.js";

// The request as the auth guard leaves it.
export interface AuthenticatedRequest {
  user?: User;
}

// Rails' current_user: the user whose token the guard accepted.
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): User => {
  const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
  if (user === undefined) throw new Error('@CurrentUser() on a route the auth guard did not authenticate');
  return user;
});
