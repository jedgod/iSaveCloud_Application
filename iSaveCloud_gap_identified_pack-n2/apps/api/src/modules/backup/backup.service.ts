import { Injectable } from '@nestjs/common';
@Injectable()
export class BackupService {
  status() { return { module: 'backup', status: 'ready' }; }
}
