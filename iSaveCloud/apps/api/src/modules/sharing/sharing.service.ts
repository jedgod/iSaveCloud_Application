import { Injectable } from '@nestjs/common';
@Injectable()
export class SharingService {
  status() { return { module: 'sharing', status: 'ready' }; }
}
