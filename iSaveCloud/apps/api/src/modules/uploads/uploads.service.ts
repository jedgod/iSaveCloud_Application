import { Injectable } from '@nestjs/common';
@Injectable()
export class UploadsService {
  status() { return { module: 'uploads', status: 'ready' }; }
}
