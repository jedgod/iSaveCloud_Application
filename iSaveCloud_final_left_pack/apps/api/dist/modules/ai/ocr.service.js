var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var OcrService_1;
import { Injectable, Logger } from '@nestjs/common';
import { TextractClient, DetectDocumentTextCommand, } from '@aws-sdk/client-textract';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
const OCR_PROVIDER = process.env.OCR_PROVIDER ?? 'textract';
let OcrService = OcrService_1 = class OcrService {
    logger = new Logger(OcrService_1.name);
    s3 = new S3Client({
        endpoint: process.env.S3_ENDPOINT,
        region: process.env.S3_REGION ?? 'us-east-1',
        forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
        credentials: {
            accessKeyId: process.env.S3_ACCESS_KEY ?? '',
            secretAccessKey: process.env.S3_SECRET_KEY ?? '',
        },
    });
    textract = new TextractClient({
        region: process.env.AWS_REGION ?? process.env.S3_REGION ?? 'us-east-1',
        credentials: {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? process.env.S3_ACCESS_KEY ?? '',
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? process.env.S3_SECRET_KEY ?? '',
        },
    });
    async extractTextForFile(fileId) {
        if (OCR_PROVIDER === 'mock') {
            return `[mock OCR] text extracted for file ${fileId}`;
        }
        const bucket = process.env.S3_BUCKET ?? 'isavecloud';
        const key = `uploads/${fileId}`;
        try {
            if (OCR_PROVIDER === 'textract') {
                return await this.runTextract(bucket, key);
            }
        }
        catch (err) {
            this.logger.warn(`OCR failed for file ${fileId}: ${err.message}. Returning empty text.`);
        }
        return '';
    }
    async runTextract(bucket, key) {
        const getCmd = new GetObjectCommand({ Bucket: bucket, Key: key });
        const s3Obj = await this.s3.send(getCmd);
        const stream = s3Obj.Body;
        const chunks = [];
        await new Promise((resolve, reject) => {
            stream.on('data', (chunk) => chunks.push(chunk));
            stream.on('end', resolve);
            stream.on('error', reject);
        });
        const bytes = Buffer.concat(chunks);
        const cmd = new DetectDocumentTextCommand({
            Document: { Bytes: bytes },
        });
        const response = await this.textract.send(cmd);
        const lines = (response.Blocks ?? [])
            .filter((b) => b.BlockType === 'LINE' && b.Text)
            .map((b) => b.Text);
        return lines.join('\n');
    }
};
OcrService = OcrService_1 = __decorate([
    Injectable()
], OcrService);
export { OcrService };
//# sourceMappingURL=ocr.service.js.map