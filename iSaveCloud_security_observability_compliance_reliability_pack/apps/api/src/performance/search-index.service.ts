import { Injectable } from '@nestjs/common';

@Injectable()
export class SearchIndexService {
  async indexFile(input: { id: string; tenantId: string; name: string; text?: string; tags?: string[] }) {
    return { indexed: true, ...input };
  }
  async search(tenantId: string, q: string) { return { tenantId, q, results: [] }; }
}
