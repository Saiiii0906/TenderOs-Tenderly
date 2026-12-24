import { z } from 'zod';

const boolString = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : v.toLowerCase() === 'true'));

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  FRONTEND_ORIGIN: z
    .string()
    .min(1)
    .default('http://localhost:5173,http://127.0.0.1:5173,http://localhost:8081'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DIRECT_DATABASE_URL: z.string().optional(),
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters for HMAC-SHA256 signing'),
  JWT_ISSUER: z.string().min(1).default('tenderly-api'),
  JWT_AUDIENCE: z.string().min(1).default('tenderly-web'),
  SESSION_SECRET: z
    .string()
    .min(32, 'SESSION_SECRET must be at least 32 characters for token HMAC hashing'),
  MFA_ENCRYPTION_KEY: z
    .string()
    .min(32, 'MFA_ENCRYPTION_KEY must be at least 32 characters for AES-256-GCM encryption'),
  COOKIE_SECURE: boolString.default(false),
  TRUST_PROXY: boolString.default(false),
  ALLOW_DEV_SEED: boolString.default(false),
  STORAGE_PROVIDER: z.enum(['minio', 'aws_s3']).default('minio'),
  S3_ENDPOINT: z.string().optional(),
  S3_PUBLIC_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET: z.string().min(1).default('tenderly-documents'),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: boolString.default(true),
  SMTP_HOST: z.string().default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_FROM: z.string().default('no-reply@tenderly.local'),
  SCANNER_MODE: z.enum(['dev_signature', 'clamav']).default('dev_signature'),
  CLAMAV_HOST: z.string().default('127.0.0.1'),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  OUTBOX_WORKER_ENABLED: boolString.default(true),
  OPENAI_MODEL: z.string().min(1).default('gpt-4o-2024-08-06'),
  AI_DAILY_ORG_LIMIT: z.coerce.number().int().min(1).max(10000).default(100),
  SWAGGER_ENABLED: boolString.default(false),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type AppEnv = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): AppEnv {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'env'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production' && !env.COOKIE_SECURE) {
    throw new Error('COOKIE_SECURE must be true in production environments.');
  }
  if (env.NODE_ENV === 'production' && env.ALLOW_DEV_SEED) {
    throw new Error('ALLOW_DEV_SEED cannot be enabled in production environments.');
  }
  return env;
}
