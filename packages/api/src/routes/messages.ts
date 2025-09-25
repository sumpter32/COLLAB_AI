import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';

const CreateMessageSchema = z.object({
  roomId: z.string().uuid(),
  text: z.string().min(1),
  aiMode: z.enum(['default', 'reasoning', 'research']).optional(),
  requestAI: z.boolean().optional(),
});

const GetMessagesSchema = z.object({
  limit: z.coerce.number().min(1).max(100).default(50),
  before: z.string().datetime().optional(),
});

export async function messageRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.authenticate);

  app.get('/:roomId', async (request, reply) => {
    const { roomId } = request.params as { roomId: string };
    const userId = (request.user as any).id;
    const query = request.query as any;

    const memberCheck = await app.pg.query(
      'SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2',
      [roomId, userId]
    );

    if (memberCheck.rows.length === 0) {
      return reply.code(403).send({ error: 'Not a member of this room' });
    }

    try {
      const { limit, before } = GetMessagesSchema.parse(query);

      let messagesQuery = `
        SELECT m.*, u.name as user_name, u.email as user_email
        FROM messages m
        LEFT JOIN users u ON m.user_id = u.id
        WHERE m.room_id = $1
      `;
      const queryParams: any[] = [roomId];

      if (before) {
        messagesQuery += ' AND m.created_at < $2';
        queryParams.push(before);
      }

      messagesQuery += ' ORDER BY m.created_at DESC LIMIT $' + (queryParams.length + 1);
      queryParams.push(limit);

      const result = await app.pg.query(messagesQuery, queryParams);

      return { messages: result.rows.reverse() };
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.code(400).send({ error: error.errors });
      }
      throw error;
    }
  });

  app.post('/', async (request, reply) => {
    const userId = (request.user as any).id;

    try {
      const { roomId, text, aiMode, requestAI } = CreateMessageSchema.parse(request.body);

      const memberCheck = await app.pg.query(
        'SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2',
        [roomId, userId]
      );

      if (memberCheck.rows.length === 0) {
        return reply.code(403).send({ error: 'Not a member of this room' });
      }

      const messageId = uuidv4();
      const shouldTriggerAI = requestAI || text.includes('@ai') || text.startsWith('/ask');

      await app.pg.query(
        `INSERT INTO messages (id, room_id, user_id, kind, text, ai_mode, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [messageId, roomId, userId, 'human', text, aiMode || null, new Date()]
      );

      const message = {
        id: messageId,
        room_id: roomId,
        user_id: userId,
        kind: 'human',
        text,
        ai_mode: aiMode || null,
        created_at: new Date().toISOString(),
      };

      app.io.to(roomId).emit('message', message);

      if (shouldTriggerAI) {
        const jobData = {
          roomId,
          messageId,
          aiMode: aiMode || 'default',
          userId,
        };

        await app.redis.lpush('ai-queue', JSON.stringify(jobData));
      }

      return { message };
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.code(400).send({ error: error.errors });
      }
      throw error;
    }
  });
}