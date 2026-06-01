import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
export function setupSwagger(app) {
    const config = new DocumentBuilder()
        .setTitle('iSaveCloud API')
        .setDescription('Cloud drive, secure vault, sharing, billing, and device trust API')
        .setVersion('1.0.0')
        .addBearerAuth()
        .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('docs', app, document);
}
//# sourceMappingURL=swagger.js.map