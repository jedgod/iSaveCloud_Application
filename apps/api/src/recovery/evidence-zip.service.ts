import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import archiver from 'archiver';
import { PassThrough } from 'stream';

@Injectable()
export class EvidenceZipService {
  constructor(private readonly prisma: PrismaService) {}

  async createZipStream(userId: string, caseId: string) {
    const recoveryCase = await this.prisma.recoveryCase.findFirst({
      where: { id: caseId, userId },
      include: {
        device: true,
        evidence: { orderBy: { createdAt: 'asc' } },
        locations: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!recoveryCase) throw new NotFoundException('Recovery case not found');

    const stream = new PassThrough();
    const archive = archiver('zip', { zlib: { level: 9 } });

    archive.pipe(stream);

    archive.append(
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          recoveryCase,
        },
        null,
        2,
      ),
      { name: 'recovery-case.json' },
    );

    archive.append(JSON.stringify(recoveryCase.evidence, null, 2), {
      name: 'evidence-timeline.json',
    });

    archive.append(JSON.stringify(recoveryCase.locations, null, 2), {
      name: 'location-timeline.json',
    });

    archive.append(
      [
        'iSaveCloud Recovery Evidence Package',
        `Case ID: ${recoveryCase.id}`,
        `Device: ${recoveryCase.device.name}`,
        `Type: ${recoveryCase.type}`,
        `Status: ${recoveryCase.status}`,
        `Exported: ${new Date().toISOString()}`,
      ].join('\n'),
      { name: 'README.txt' },
    );

    archive.finalize();

    return stream;
  }
}
