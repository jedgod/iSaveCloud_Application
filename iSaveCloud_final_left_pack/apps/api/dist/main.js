import "reflect-metadata";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { NestFactory } from "@nestjs/core";
import { ValidationPipe } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module.js";
async function bootstrap() {
    const app = await NestFactory.create(AppModule, { cors: false });
    const apiPrefix = process.env.API_PREFIX || "api/v1";
    const allowedOrigins = [
        process.env.WEB_ORIGIN || "http://localhost:3000",
        process.env.ADMIN_ORIGIN || "http://localhost:3001",
        "http://localhost:19006"
    ];
    app.use(helmet());
    app.use(cookieParser());
    app.enableCors({
        origin(origin, callback) {
            if (!origin || allowedOrigins.includes(origin))
                return callback(null, true);
            return callback(new Error(`CORS blocked origin: ${origin}`), false);
        },
        credentials: true,
        methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization", "X-Device-Id", "X-Request-Id"]
    });
    app.setGlobalPrefix(apiPrefix);
    app.useGlobalPipes(new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true
    }));
    const swaggerConfig = new DocumentBuilder()
        .setTitle("iSaveCloud API")
        .setDescription("Backend API for iSaveCloud cloud drive, vault, billing, devices, sharing, and backup.")
        .setVersion("1.0.0")
        .addBearerAuth()
        .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup(`${apiPrefix}/docs`, app, document);
    const port = Number(process.env.PORT || 4000);
    await app.listen(port);
    console.log(`iSaveCloud API running at http://localhost:${port}/${apiPrefix}`);
    console.log(`Swagger docs at http://localhost:${port}/${apiPrefix}/docs`);
}
bootstrap();
//# sourceMappingURL=main.js.map