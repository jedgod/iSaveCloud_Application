import { Injectable, NestMiddleware, BadRequestException } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';

const BLOCKED_PATTERNS = [/<script/i, /javascript:/i, /\bUNION\b.+\bSELECT\b/i, /\.\.\//, /\x00/];

function walk(value: unknown): boolean {
  if (typeof value === 'string') return BLOCKED_PATTERNS.some((p) => p.test(value));
  if (Array.isArray(value)) return value.some(walk);
  if (value && typeof value === 'object') return Object.values(value).some(walk);
  return false;
}

@Injectable()
export class RequestSanitizerMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction) {
    if (walk(req.body) || walk(req.query) || walk(req.params)) {
      throw new BadRequestException('Potentially unsafe input rejected');
    }
    next();
  }
}
