import { ExecutionContext, Injectable } from "@nestjs/common";
import { ThrottlerException, ThrottlerGuard, ThrottlerLimitDetail } from "@nestjs/throttler";

// The throttler guard for login, with a standard Retry-After on the 429. The module's
// setHeaders: false drops the library's own headers (X-RateLimit-*-<name>, Retry-After-<name>);
// LoginThrottlerFilter writes the body.
@Injectable()
export class LoginThrottlerGuard extends ThrottlerGuard {
  protected override throwThrottlingException(context: ExecutionContext, throttlerLimitDetail: ThrottlerLimitDetail): Promise<void> {
    const { res } = this.getRequestResponse(context);
    // Whole seconds until the block ends, already rounded up by the storage.
    this.setResponseHeader(res, 'Retry-After', throttlerLimitDetail.timeToBlockExpire);
    return Promise.reject(new ThrottlerException());
  }
}
