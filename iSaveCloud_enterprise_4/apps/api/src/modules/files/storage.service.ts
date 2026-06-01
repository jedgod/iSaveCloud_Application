import { Injectable } from "@nestjs/common";

@Injectable()
export class StorageService {
  async upload(key: string, data: Buffer, contentType?: string): Promise<void> {
    void key;
    void data;
    void contentType;
    // Placeholder storage implementation for local scaffold builds.
  }
}
