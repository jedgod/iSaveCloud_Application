import { Injectable } from '@nestjs/common';
import crypto from 'crypto';

@Injectable()
export class DeduplicationService {
  hash(buffer: Buffer) { return crypto.createHash('sha256').update(buffer).digest('hex'); }
  async findDuplicate(sha256: string) { return { sha256, duplicateFound: false, existingFileId: null }; }
}
