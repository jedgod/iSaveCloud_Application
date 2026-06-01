import { Injectable, NestMiddleware, ForbiddenException } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class CsrfMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    let token = req.cookies?.['csrf_token'];
    if (!token) {
      token = crypto.randomBytes(32).toString('hex');
      res.cookie('csrf_token', token, { httpOnly: false, secure: true, sameSite: 'strict' });
    }
    if (!SAFE.has(req.method)) {
      const supplied = req.header('x-csrf-token');
      if (!supplied || supplied !== token) throw new ForbiddenException('CSRF validation failed');
    }
    next();
  }
}
