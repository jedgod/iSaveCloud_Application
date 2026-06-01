import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class SecretsRotationService {
  private readonly logger = new Logger(SecretsRotationService.name);
  async rotateJwtSigningKey() {
    this.logger.warn('Rotate JWT key through your KMS/secret manager and publish new JWKS kid.');
    return { rotated: false, reason: 'Provider adapter required' };
  }
  async rotateStorageAccessKey() {
    this.logger.warn('Rotate storage access keys through cloud provider IAM.');
    return { rotated: false, reason: 'Provider adapter required' };
  }
}
