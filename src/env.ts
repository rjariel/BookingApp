import { z } from 'zod';

/**
 * Typed, validated environment. Imported by server code only.
 * Set SKIP_ENV_VALIDATION=1 to bypass during builds without real secrets
 * (CI build step, Docker image builds, etc.).
 */
const schema = z.object({
  DATABASE_URL: z.string().url(),
  AUTH_SECRET: z.string().min(1),
  AUTH_URL: z.string().url().optional(),
  // Password-reset email via the studio Gmail (all optional: without them reset is off in prod).
  GMAIL_USER: z.string().email().optional(),
  GMAIL_APP_PASSWORD: z.string().optional(),
  EMAIL_FROM_NAME: z.string().optional(),
  // Website gallery (all optional: without them the site uses its bundled photos).
  GOOGLE_DRIVE_GALLERY_FOLDER_ID: z.string().optional(),
  GOOGLE_SERVICE_ACCOUNT_EMAIL: z.string().optional(),
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: z.string().optional(),
  GALLERY_SOURCE: z.enum(['drive', 'fixture', 'bundled']).optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

const skipValidation =
  process.env.SKIP_ENV_VALIDATION === '1' || process.env.SKIP_ENV_VALIDATION === 'true';

function loadEnv(): z.infer<typeof schema> {
  if (skipValidation) {
    return process.env as unknown as z.infer<typeof schema>;
  }
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    console.error(
      '❌ Invalid environment variables:',
      JSON.stringify(parsed.error.flatten().fieldErrors, null, 2),
    );
    throw new Error('Invalid environment variables. See .env.example.');
  }
  return parsed.data;
}

export const env = loadEnv();
