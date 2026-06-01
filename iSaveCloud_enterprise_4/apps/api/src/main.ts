import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';
async function bootstrap(){
 const app = await NestFactory.create(AppModule);
 app.enableCors({ origin: process.env.WEB_URL?.split(',') ?? true, credentials: true });
 app.useGlobalPipes(new ValidationPipe({ whitelist:true, transform:true }));
 const config = new DocumentBuilder().setTitle('iSaveCloud API').setDescription('Cloud drive, vault, billing, sharing API').setVersion('1.0').addBearerAuth().build();
 SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
 await app.listen(Number(process.env.API_PORT ?? 4000));
}
bootstrap();
