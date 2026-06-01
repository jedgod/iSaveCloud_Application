import { createHash } from 'crypto';
import { Injectable } from '@nestjs/common';

@Injectable()
export class DuplicateDetectionService {
  async checkDuplicate(fileId: string, text: string) {
    const contentHash = createHash('sha256').update(text).digest('hex');

    // Replace with DB query:
    // const match = await prisma.fileIndex.findFirst({ where: { contentHash, fileId: { not: fileId } } })
    return {
      fileId,
      contentHash,
      duplicateFound: false,
      matchedFileId: null,
      confidence: 0,
    };
  }
}
