import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createClient } from 'redis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { inTransaction, notify, publishThrough } from '../src/db.js';
import { createHub, type Hub } from '../src/hub.js';
import { bowl, seedDemoMatch } from '../src/matches.js';
import { publishToRedis } from '../src/redis.js';
import { databaseUrl, pool, resetDatabase } from './helpers.js';

const url = process.env.TEST_REDIS_URL; // CI always sets it

describe.skipIf(!url)('two servers sharing events through Redis', () => {
  const servers: { server: Server; hub: Hub }[] = [];
  const sockets: WebSocket[] = [];
  const published: string[] = []; // everything that went through Redis
  let stopPublishing: () => void;
  let spy: ReturnType<typeof createClient>;

  async function fanOn(server: Server) {
    const { port } = server.address() as AddressInfo;
    const socket = new WebSocket(`ws://localhost:${port}/ws?matchId=demo`);
    sockets.push(socket);
    const seqs: number[] = [];
    socket.on('message', (data) => seqs.push(JSON.parse(String(data)).seq));
    await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
    return () => seqs;
  }
  const save = async () => (await bowl(pool, 'demo', 1000))!.seq;

  beforeAll(async () => {
    await resetDatabase();
    await seedDemoMatch(pool, 20);
    spy = createClient({ url: url! });
    spy.on('error', () => {}); // the last test cuts this connection too
    await spy.connect();
    await spy.subscribe('events', (text) => published.push(text));
    stopPublishing = await publishToRedis(url!);
    for (let i = 0; i < 2; i++) {
      const server = createServer();
      const hub = await createHub(pool, server, databaseUrl, url);
      await new Promise<void>((resolve) => server.listen(0, resolve));
      servers.push({ server, hub });
    }
  });
  afterAll(async () => {
    for (const s of sockets) s.terminate();
    for (const { server, hub } of servers) { hub.close(); server.close(); }
    stopPublishing?.();
    spy?.destroy();
    await pool.end();
  });

  it('sends each ball to the fans on both', async () => {
    const fans = [await fanOn(servers[0]!.server), await fanOn(servers[1]!.server)];
    const seq = await save();
    for (const seqs of fans) await expect.poll(seqs).toEqual([seq]);
    await expect.poll(() => published.map((text) => JSON.parse(text).seq)).toContain(seq);
  });

  it('sends nothing that was not saved', async () => {
    const before = published.length;
    await expect(inTransaction(pool, async (tx) => {
      await notify(tx, { type: 'chat', matchId: 'demo' });
      throw new Error('changed my mind');
    })).rejects.toThrow('changed my mind');
    const seq = await save(); // Redis keeps the order, so anything sent above would arrive before this
    await expect.poll(() => published.slice(before).map((text) => JSON.parse(text).seq)).toEqual([seq]);
  });

  it('catches up after losing Redis', async () => {
    const seqs = await fanOn(servers[1]!.server);
    publishThrough(() => {}); // this ball is saved, but Redis never carries it
    const missed = await save();
    const admin = createClient({ url: url! });
    await admin.connect();
    await admin.sendCommand(['CLIENT', 'KILL', 'TYPE', 'pubsub']); // cuts every listener
    await expect.poll(seqs, { timeout: 4000 }).toEqual([missed]);
    admin.destroy();
  });
});
