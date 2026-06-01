import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { MeiliSearch, Index } from 'meilisearch';

const MEILI_HOST = process.env.MEILI_HOST ?? 'http://localhost:7700';
const MEILI_MASTER_KEY = process.env.MEILI_MASTER_KEY ?? 'dev_master_key';
const INDEX_NAME = 'files';

export type IndexedFile = {
  id: string;
  text: string;
  tags: string[];
  summary: string;
};

@Injectable()
export class SemanticSearchService implements OnModuleInit {
  private readonly logger = new Logger(SemanticSearchService.name);
  private readonly client: MeiliSearch;
  private index: Index<IndexedFile> | null = null;

  constructor() {
    this.client = new MeiliSearch({
      host: MEILI_HOST,
      apiKey: MEILI_MASTER_KEY,
    });
  }

  async onModuleInit() {
    try {
      // client.index() returns a typed Index reference synchronously (no network call)
      this.index = this.client.index<IndexedFile>(INDEX_NAME);
      // Ensure the index exists on the server; ignore error if it already exists
      await this.client.createIndex(INDEX_NAME, { primaryKey: 'id' }).catch(() => undefined);
      await this.index.updateSettings({
        searchableAttributes: ['text', 'summary', 'tags'],
        filterableAttributes: ['tags'],
      });
      this.logger.log(`Meilisearch index '${INDEX_NAME}' ready at ${MEILI_HOST}`);
    } catch (err) {
      this.logger.warn(
        `Meilisearch unavailable — search degraded. Error: ${(err as Error).message}`,
      );
    }
  }

  async indexFile(file: IndexedFile) {
    if (this.index) {
      await this.index.addDocuments([file]);
    }
    return { indexed: true, id: file.id };
  }

  async search(query: string): Promise<{ fileId: string; summary: string; tags: string[] }[]> {
    const q = (query ?? '').trim();
    if (!q) return [];

    if (this.index) {
      try {
        const result = await this.index.search<IndexedFile>(q, { limit: 20 });
        return result.hits.map((hit) => ({
          fileId: hit.id,
          summary: hit.summary,
          tags: hit.tags,
        }));
      } catch (err) {
        this.logger.warn(`Meilisearch search failed: ${(err as Error).message}`);
      }
    }

    return [];
  }
}
