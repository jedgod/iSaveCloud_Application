import { Module } from '@nestjs/common';
import { SecureRevealController } from './secure-reveal.controller';
import { SecureRevealService } from './secure-reveal.service';
import { PrismaModule } from '../../prisma/prisma.module';

@Module({ imports: [PrismaModule], controllers: [SecureRevealController], providers: [SecureRevealService] })
export class SecureRevealModule {}
