import { Injectable, Logger } from '@nestjs/common';
import {
  TextractClient,
  DetectDocumentTextCommand,
  Block,
} from '@aws-sdk/client-textract';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { Readable } from 'stream';

const OCR_PROVIDER = process.env.OCR_PROVIDER ?? 'textract';

@Injectable()
export class OcrService {
  private readonly logger = new Logger(OcrService.name);

  private readonly s3 = new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION ?? 'us-east-1',
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY ?? '',
      secretAccessKey: process.env.S3_SECRET_KEY ?? '',
    },
  });

  private readonly textract = new TextractClient({
    region: process.env.AWS_REGION ?? process.env.S3_REGION ?? 'us-east-1',
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? process.env.S3_ACCESS_KEY ?? '',
      secretAccessKey:
        process.env.AWS_SECRET_ACCESS_KEY ?? process.env.S3_SECRET_KEY ?? '',
    },
  });

  async extractTextForFile(fileId: string): Promise<string> {
    if (OCR_PROVIDER === 'mock') {
      return `[mock OCR] text extracted for file ${fileId}`;
    }

    const bucket = process.env.S3_BUCKET ?? 'isavecloud';
    const key = `uploads/${fileId}`;

    try {
      if (OCR_PROVIDER === 'textract') {
        return await this.runTextract(bucket, key);
      }
    } catch (err) {
      this.logger.warn(
        `OCR failed for file ${fileId}: ${(err as Error).message}. Returning empty text.`,
      );
    }

    return '';
  }

  private async runTextract(bucket: string, key: string): Promise<string> {
    // Fetch raw bytes from S3 first (works for both AWS S3 and local MinIO)
    const getCmd = new GetObjectCommand({ Bucket: bucket, Key: key });
    const s3Obj = await this.s3.send(getCmd);
    const stream = s3Obj.Body as Readable;
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', resolve);
      stream.on('error', reject);
    });
    const bytes = Buffer.concat(chunks);

    const cmd = new DetectDocumentTextCommand({
      Document: { Bytes: bytes },
    });
    const response = await this.textract.send(cmd);

    const lines = (response.Blocks ?? [])
      .filter((b: Block) => b.BlockType === 'LINE' && b.Text)
      .map((b: Block) => b.Text as string);

    return lines.join('\n');
  }
}
