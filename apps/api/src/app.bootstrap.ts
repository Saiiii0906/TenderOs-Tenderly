import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';

export function configureApp(app: INestApplication, options?: { enableSwagger?: boolean }): void {
  const config = app.get(ConfigService);
  const frontendOrigins = config
    .get<string>('FRONTEND_ORIGIN', 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const nodeEnv = config.get<string>('NODE_ENV', 'development');
  const trustProxy = config.get<boolean>('TRUST_PROXY', false);
  if (trustProxy || nodeEnv === 'production' || nodeEnv === 'staging') {
    const httpAdapter = app.getHttpAdapter();
    if (httpAdapter?.getType?.() === 'express') {
      (httpAdapter.getInstance() as express.Express).set('trust proxy', 1);
    }
  }

  app.useLogger(app.get(Logger));
  app.use(helmet());
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  app.enableCors({
    origin: frontendOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Request-Id'],
  });

  app.setGlobalPrefix('api/v1');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      errorHttpStatusCode: 422,
    }),
  );

  const swaggerEnabled = options?.enableSwagger ?? config.get<boolean>('SWAGGER_ENABLED', false);

  if (swaggerEnabled && nodeEnv !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Tenderly Procurement API')
      .setDescription(
        'Multi-organization procurement REST API with Argon2id/cookie auth, RBAC, Platform Admin Blindness, private S3 storage, and append-only audit logs.',
      )
      .setVersion('1.0.0')
      .addBearerAuth()
      .addCookieAuth('tenderly_access')
      .build();

    const doc = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/v1/docs', app, doc);
  }
}
