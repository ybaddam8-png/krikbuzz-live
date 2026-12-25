import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const example = parseEnv(readFileSync('.env.example', 'utf8'));
// The two values that the setup command in the README fills in.
const env: NodeJS.ProcessEnv = { ...example, JWT_SECRET: 'j'.repeat(64), ADMIN_PASSWORD: 'p'.repeat(24) };

it('starts with .env.example once its two secrets are filled in', () => {
  expect(loadConfig(env)).toMatchObject({ PORT: 8080, BALL_INTERVAL_MS: 2700, OVERS_PER_INNINGS: 20 });
});

it('makes the test logins that the README gives', () => {
  const readme = readFileSync('README.md', 'utf8');
  expect(readme).toContain(`| Fan | \`${env.FAN_EMAIL}\` | \`${env.FAN_PASSWORD}\` |`);
  expect(readme).toContain(`| Admin | \`${env.DEMO_ADMIN_EMAIL}\` | \`${env.DEMO_ADMIN_PASSWORD}\` |`);
});

it.each(['REDIS_URL', 'DEMO_ADMIN_PASSWORD', 'GEMINI_API_KEY', 'GROQ_API_KEY'] as const)('takes a blank or missing %s as not set', (name) => {
  expect(loadConfig({ ...env, [name]: '' })[name]).toBeUndefined();
  expect(loadConfig({ ...env, [name]: undefined })[name]).toBeUndefined();
});

it('refuses to start with a weak secret, and says which one without repeating it', () => {
  const start = () => loadConfig({ ...env, JWT_SECRET: 'too-short', DEMO_ADMIN_PASSWORD: 'tiny' });
  expect(start).toThrow(/JWT_SECRET: must be at least 32 characters\n  DEMO_ADMIN_PASSWORD: Too small/);
  expect(start).not.toThrow(/too-short|tiny/);
});
