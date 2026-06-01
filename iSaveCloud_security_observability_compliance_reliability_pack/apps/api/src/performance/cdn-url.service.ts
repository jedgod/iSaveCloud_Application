import { Injectable } from '@nestjs/common';

@Injectable()
export class CdnUrlService {
  publicUrl(path: string) {
    const base = process.env.CDN_BASE_URL ?? 'https://cdn.example.com';
    return `${base}/${path.replace(/^\//, '')}`;
  }
}
