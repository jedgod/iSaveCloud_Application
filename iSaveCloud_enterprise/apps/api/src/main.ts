import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { AppModule } from './app.module';
async function bootstrap(){
 const app = await NestFactory.create(AppModule);
 app.use(helmet());
 app.enableCors({origin:true, credentials:true});
 app.setGlobalPrefix('api/v1');
 await app.listen(process.env.PORT || 4000);
}
bootstrap();
