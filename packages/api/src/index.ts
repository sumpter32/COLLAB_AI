import fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import postgres from '@fastify/postgres';
import redis from '@fastify/redis';
import websocket from '@fastify/websocket';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import dotenv from 'dotenv';
import { authRoutes } from './routes/auth.js';
import { roomRoutes } from './routes/rooms.js';
import { messageRoutes } from './routes/messages.js';
import { modelRoutes } from './routes/models.js';
import { setupSocketHandlers } from './socket/handlers.js';

dotenv.config();

const app = fastify({ logger: true });

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-production';
const DATABASE_URL = process.env.DATABASE_URL || 'postgresql://collab:password@localhost:5432/collab';
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

async function start() {
  await app.register(cors, {
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    credentials: true,
  });

  await app.register(jwt, {
    secret: JWT_SECRET,
    sign: {
      expiresIn: '7d',
    },
  });

  await app.register(postgres, {
    connectionString: DATABASE_URL,
  });

  await app.register(redis, {
    url: REDIS_URL,
  });

  await app.register(websocket);

  app.decorate('authenticate', async function (request: any, reply: any) {
    try {
      await request.jwtVerify();
    } catch (err) {
      reply.send(err);
    }
  });

  const io = new Server(app.server, {
    cors: {
      origin: process.env.FRONTEND_URL || 'http://localhost:5173',
      credentials: true,
    },
  });

  const pubClient = new Redis(REDIS_URL);
  const subClient = pubClient.duplicate();
  io.adapter(createAdapter(pubClient, subClient));

  app.decorate('io', io);

  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(roomRoutes, { prefix: '/api/rooms' });
  await app.register(messageRoutes, { prefix: '/api/messages' });
  await app.register(modelRoutes, { prefix: '/api/models' });

  setupSocketHandlers(io, app);

  app.get('/health', async () => {
    return { status: 'ok', timestamp: new Date().toISOString() };
  });

  try {
    await app.listen({ port: PORT as number, host: '0.0.0.0' });
    console.log(`Server is running on port ${PORT}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();