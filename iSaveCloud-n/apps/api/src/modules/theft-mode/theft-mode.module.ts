import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TheftModeController } from './theft-mode.controller';
import { TheftModeService } from './theft-mode.service';
@Module({ imports: [JwtModule.register({})], controllers: [TheftModeController], providers: [TheftModeService] })
export class TheftModeModule {}
