import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/auth.js';

it('opens pages at once while many fans sign up', async () => {
  let hashed = 0;
  const signups = Array.from({ length: 24 }, () => hashPassword('secret12').then(() => { hashed++; }));
  await promisify(gzip)('a page');
  expect(hashed).toBeLessThan(8); // with no limit the page waits for nearly all 24
  await Promise.all(signups);
  expect(hashed).toBe(24);
});

it('gives the place to the next in line, also after a failure', async () => {
  const stored = await hashPassword('secret12');
  const broken = Array.from({ length: 6 }, () => verifyPassword(undefined as unknown as string, stored).catch(() => 'failed'));
  expect(await Promise.all(broken)).toEqual(Array(6).fill('failed'));
  expect(await verifyPassword('secret12', stored)).toBe(true);
  expect(await verifyPassword('secret13', stored)).toBe(false);
});
