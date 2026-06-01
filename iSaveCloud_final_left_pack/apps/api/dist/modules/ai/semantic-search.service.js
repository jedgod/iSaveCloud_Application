var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var SemanticSearchService_1;
import { Injectable, Logger } from '@nestjs/common';
import { MeiliSearch } from 'meilisearch';
const MEILI_HOST = process.env.MEILI_HOST ?? 'http://localhost:7700';
const MEILI_MASTER_KEY = process.env.MEILI_MASTER_KEY ?? 'dev_master_key';
const INDEX_NAME = 'files';
let SemanticSearchService = SemanticSearchService_1 = class SemanticSearchService {
    logger = new Logger(SemanticSearchService_1.name);
    client;
    index = null;
    constructor() {
        this.client = new MeiliSearch({
            host: MEILI_HOST,
            apiKey: MEILI_MASTER_KEY,
        });
    }
    async onModuleInit() {
        try {
            this.index = this.client.index(INDEX_NAME);
            await this.client.createIndex(INDEX_NAME, { primaryKey: 'id' }).catch(() => undefined);
            await this.index.updateSettings({
                searchableAttributes: ['text', 'summary', 'tags'],
                filterableAttributes: ['tags'],
            });
            this.logger.log(`Meilisearch index '${INDEX_NAME}' ready at ${MEILI_HOST}`);
        }
        catch (err) {
            this.logger.warn(`Meilisearch unavailable — search degraded. Error: ${err.message}`);
        }
    }
    async indexFile(file) {
        if (this.index) {
            await this.index.addDocuments([file]);
        }
        return { indexed: true, id: file.id };
    }
    async search(query) {
        const q = (query ?? '').trim();
        if (!q)
            return [];
        if (this.index) {
            try {
                const result = await this.index.search(q, { limit: 20 });
                return result.hits.map((hit) => ({
                    fileId: hit.id,
                    summary: hit.summary,
                    tags: hit.tags,
                }));
            }
            catch (err) {
                this.logger.warn(`Meilisearch search failed: ${err.message}`);
            }
        }
        return [];
    }
};
SemanticSearchService = SemanticSearchService_1 = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [])
], SemanticSearchService);
export { SemanticSearchService };
//# sourceMappingURL=semantic-search.service.js.map