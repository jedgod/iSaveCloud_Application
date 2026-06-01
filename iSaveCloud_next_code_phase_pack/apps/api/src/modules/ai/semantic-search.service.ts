import { Injectable } from '@nestjs/common';

type IndexedFile = {
  id: string;
  text: string;
  tags: string[];
  summary: string;
};

@Injectable()
export class SemanticSearchService {
  private readonly memoryIndex = new Map<string, IndexedFile>();

  async indexFile(file: IndexedFile) {
    this.memoryIndex.set(file.id, file);
    return { indexed: true, id: file.id };
  }

  async search(query: string) {
    const q = query.toLowerCase();
    return [...this.memoryIndex.values()]
      .filter((item) =>
        item.text.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.tags.some((tag) => tag.toLowerCase().includes(q)),
      )
      .map((item) => ({
        fileId: item.id,
        summary: item.summary,
        tags: item.tags,
      }));
  }
}
