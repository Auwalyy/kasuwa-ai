/**
 * Local MongoDB for development, so that Docker or a system install is not required.
 * Runs as a single-node replica set, because transactions need one. Data is kept in .data/mongo.
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const dbPath = fileURLToPath(new URL('../../../.data/mongo', import.meta.url));
mkdirSync(dbPath, { recursive: true });

const replSet = await MongoMemoryReplSet.create({
  replSet: { name: 'kasuwa', count: 1, storageEngine: 'wiredTiger' },
  instanceOpts: [{ port: 27027, dbPath, storageEngine: 'wiredTiger' }],
});
console.log(`MongoDB ready: ${replSet.getUri('kasuwa_dev')}`);

const stop = async () => {
  await replSet.stop({ doCleanup: false });
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
