import http from 'http';
import { env } from './config/env';
import { connectDatabase } from './config/db';
import { createApp } from './app';
import { socketManager } from './sockets/socketManager';
import { seedDatabase } from './utils/seed';

async function startServer(): Promise<void> {
  let mongod: { stop: () => Promise<boolean> } | null = null;

  if (process.env.USE_MEMORY_DB === 'true') {
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const memServer = await MongoMemoryServer.create();
    mongod = memServer;
    const memUri = memServer.getUri();
    console.log('[Server] Starting with in-memory MongoDB for local preview...');
    await connectDatabase(memUri);
    await seedDatabase();
  } else {
    await connectDatabase();
  }

  const app = createApp();
  const httpServer = http.createServer(app);
  socketManager.init(httpServer);

  const shutdown = async () => {
    httpServer.close();
    if (mongod) {
      await mongod.stop().catch(() => undefined);
    }
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());

  httpServer.listen(env.port, () => {
    console.log(`[Server] Running in ${env.nodeEnv} mode on http://localhost:${env.port}`);
    console.log(`[Socket.IO] Listening on ws://localhost:${env.port}`);
  });
}

startServer().catch((err) => {
  console.error('[Server] Fatal startup error:', err);
  process.exit(1);
});
