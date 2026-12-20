import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { NextFunction, Response } from 'express';
import { RequestWithPrincipal } from '../decorators/auth.decorators';
import { requestContextStorage } from '../types/request-context';

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: RequestWithPrincipal, res: Response, next: NextFunction): void {
    const incoming = req.header('x-request-id');
    const requestId = incoming && /^[a-zA-Z0-9-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('Cache-Control', 'no-store, private');
    requestContextStorage.run({ requestId }, () => next());
  }
}
