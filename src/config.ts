import { z } from 'zod';

/** A setting that may be left out. In .env a blank line means the same as no line. */
const optional = (text: z.ZodString) => z.preprocess((value) => value || undefined, text.optional());

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
  // Redis carries events between servers. Without it, Postgres does.
  REDIS_URL: optional(z.string()),
  PORT: z.coerce.number().int().default(8080),
  ADMIN_EMAIL: z.email(),
  ADMIN_PASSWORD: z.string().min(8),
  FAN_EMAIL: z.email(),
  FAN_PASSWORD: z.string().min(8),
  // An admin whose password may be published, so judges can try the admin route.
  DEMO_ADMIN_EMAIL: z.email().default('demo-admin@krikbuzz.test'),
  DEMO_ADMIN_PASSWORD: optional(z.string().min(8)),
  GEMINI_API_KEY: optional(z.string()),
  // A second free AI service, used only when Gemini cannot answer.
  GROQ_API_KEY: optional(z.string()),
  BALL_INTERVAL_MS: z.coerce.number().int().min(100).max(3000).default(2700),
  OVERS_PER_INNINGS: z.coerce.number().int().min(1).max(50).default(20),
  KEEP_ROUNDS: z.coerce.number().int().min(2).default(3),
});

export type Config = z.infer<typeof schema>;

/** Read settings from the environment, and refuse to start if one is missing or wrong. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // Names and reasons only, so a bad secret never ends up in the logs.
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(`Bad configuration:\n  ${problems.join('\n  ')}`);
  }
  return parsed.data;
}
