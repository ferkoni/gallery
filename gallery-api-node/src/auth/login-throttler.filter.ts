import { ArgumentsHost, Catch, ExceptionFilter } from "@nestjs/common";
import { ThrottlerException } from "@nestjs/throttler";

// The few Fastify reply methods this filter uses (fastify isn't a direct dependency).
interface PlainReply {
  status(code: number): PlainReply;
  header(name: string, value: string): PlainReply;
  send(body: string): void;
}

// Rails' 429 (rack-attack's default responder): plain text, "Retry later\n". The Retry-After
// header is already on the reply, set by LoginThrottlerGuard.
@Catch(ThrottlerException)
export class LoginThrottlerFilter implements ExceptionFilter {
  catch(_exception: ThrottlerException, host: ArgumentsHost): void {
    host.switchToHttp().getResponse<PlainReply>()
      .status(429)
      .header('Content-Type', 'text/plain')
      .send('Retry later\n');
  }
}
