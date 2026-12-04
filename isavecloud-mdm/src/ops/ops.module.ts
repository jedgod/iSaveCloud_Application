import {Global, MiddlewareConsumer, Module, NestModule} from '@nestjs/common';
import {MetricsController} from './metrics.controller';
import {MetricsMiddleware} from './metrics.middleware';
import {MetricsService} from './metrics.service';

/** Global so the dispatcher and command lifecycle can record outcomes without every module importing it. */
@Global()
@Module({
  controllers: [MetricsController],
  providers: [MetricsService, MetricsMiddleware],
  exports: [MetricsService],
})
export class OpsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(MetricsMiddleware).forRoutes('*');
  }
}
