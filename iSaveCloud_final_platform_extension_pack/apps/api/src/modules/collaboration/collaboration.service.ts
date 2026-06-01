import { Injectable } from '@nestjs/common';
@Injectable()
export class CollaborationService {
  async list(){return [];}
  async create(input:any){return {id: crypto.randomUUID?.() || Math.random().toString(36).slice(2),...input,createdAt:new Date().toISOString()};}
}
