import { Injectable } from '@nestjs/common';

@Injectable()
export class GracefulDegradationService {
  readonly disabledFeatures = new Set((process.env.DISABLED_FEATURES ?? '').split(',').filter(Boolean));
  isEnabled(feature: string) { return !this.disabledFeatures.has(feature); }
  fallback<T>(feature: string, primary: T, degraded: T) { return this.isEnabled(feature) ? primary : degraded; }
}
