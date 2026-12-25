import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';
import { config } from './config.js';

export const db = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: config.DATABASE_URL,
    max: 8,
    connectionTimeoutMillis: 5000,
    // The pg adapter serializes Prisma timestamps as UTC values without an offset.
    options: '-c TimeZone=UTC',
  }),
});
