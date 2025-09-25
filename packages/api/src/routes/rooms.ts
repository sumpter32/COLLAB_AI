import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';

const CreateRoomSchema = z.object({
  name: z.string().min(1).max(100),
  projectBrief: z.string().optional(),
});

const UpdateRoomSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  projectBrief: z.string().optional(),
});

const InviteMemberSchema = z.object({
  userId: z.string().uuid(),
  role: z.enum(['member', 'admin']).default('member'),
});

export async function roomRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.authenticate);

  app.get('/', async (request) => {
    const userId = (request.user as any).id;

    const result = await app.pg.query(
      `SELECT r.*, rm.role as member_role
       FROM rooms r
       JOIN room_members rm ON r.id = rm.room_id
       WHERE rm.user_id = $1
       ORDER BY r.created_at DESC`,
      [userId]
    );

    return { rooms: result.rows };
  });

  app.get('/:roomId', async (request, reply) => {
    const { roomId } = request.params as { roomId: string };
    const userId = (request.user as any).id;

    const memberCheck = await app.pg.query(
      'SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2',
      [roomId, userId]
    );

    if (memberCheck.rows.length === 0) {
      return reply.code(403).send({ error: 'Not a member of this room' });
    }

    const roomResult = await app.pg.query(
      `SELECT r.*, rs.project_brief, rs.decision_log_md, rs.short_summary_md
       FROM rooms r
       LEFT JOIN room_state rs ON r.id = rs.room_id
       WHERE r.id = $1`,
      [roomId]
    );

    if (roomResult.rows.length === 0) {
      return reply.code(404).send({ error: 'Room not found' });
    }

    const membersResult = await app.pg.query(
      `SELECT u.id, u.email, u.name, rm.role, rm.joined_at
       FROM room_members rm
       JOIN users u ON rm.user_id = u.id
       WHERE rm.room_id = $1`,
      [roomId]
    );

    return {
      room: roomResult.rows[0],
      members: membersResult.rows,
    };
  });

  app.post('/', async (request, reply) => {
    try {
      const { name, projectBrief } = CreateRoomSchema.parse(request.body);
      const userId = (request.user as any).id;
      const roomId = uuidv4();

      await app.pg.query('BEGIN');

      await app.pg.query(
        'INSERT INTO rooms (id, name, owner_id, created_at) VALUES ($1, $2, $3, $4)',
        [roomId, name, userId, new Date()]
      );

      await app.pg.query(
        'INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES ($1, $2, $3, $4)',
        [roomId, userId, 'admin', new Date()]
      );

      if (projectBrief) {
        await app.pg.query(
          'INSERT INTO room_state (room_id, project_brief, updated_at) VALUES ($1, $2, $3)',
          [roomId, projectBrief, new Date()]
        );
      }

      await app.pg.query('COMMIT');

      return { roomId, name };
    } catch (error) {
      await app.pg.query('ROLLBACK');
      if (error instanceof z.ZodError) {
        return reply.code(400).send({ error: error.errors });
      }
      throw error;
    }
  });

  app.patch('/:roomId', async (request, reply) => {
    const { roomId } = request.params as { roomId: string };
    const userId = (request.user as any).id;

    const memberCheck = await app.pg.query(
      'SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2',
      [roomId, userId]
    );

    if (memberCheck.rows.length === 0 || memberCheck.rows[0].role !== 'admin') {
      return reply.code(403).send({ error: 'Only room admins can update room settings' });
    }

    try {
      const updates = UpdateRoomSchema.parse(request.body);

      if (updates.name) {
        await app.pg.query(
          'UPDATE rooms SET name = $1 WHERE id = $2',
          [updates.name, roomId]
        );
      }

      if (updates.projectBrief !== undefined) {
        await app.pg.query(
          `INSERT INTO room_state (room_id, project_brief, updated_at)
           VALUES ($1, $2, $3)
           ON CONFLICT (room_id) DO UPDATE
           SET project_brief = $2, updated_at = $3`,
          [roomId, updates.projectBrief, new Date()]
        );
      }

      return { success: true };
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.code(400).send({ error: error.errors });
      }
      throw error;
    }
  });

  app.post('/:roomId/members', async (request, reply) => {
    const { roomId } = request.params as { roomId: string };
    const requestUserId = (request.user as any).id;

    const memberCheck = await app.pg.query(
      'SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2',
      [roomId, requestUserId]
    );

    if (memberCheck.rows.length === 0 || memberCheck.rows[0].role !== 'admin') {
      return reply.code(403).send({ error: 'Only room admins can invite members' });
    }

    try {
      const { userId, role } = InviteMemberSchema.parse(request.body);

      const existingMember = await app.pg.query(
        'SELECT user_id FROM room_members WHERE room_id = $1 AND user_id = $2',
        [roomId, userId]
      );

      if (existingMember.rows.length > 0) {
        return reply.code(400).send({ error: 'User is already a member' });
      }

      await app.pg.query(
        'INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES ($1, $2, $3, $4)',
        [roomId, userId, role, new Date()]
      );

      return { success: true };
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.code(400).send({ error: error.errors });
      }
      throw error;
    }
  });

  app.delete('/:roomId/members/:userId', async (request, reply) => {
    const { roomId, userId } = request.params as { roomId: string; userId: string };
    const requestUserId = (request.user as any).id;

    if (userId !== requestUserId) {
      const memberCheck = await app.pg.query(
        'SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2',
        [roomId, requestUserId]
      );

      if (memberCheck.rows.length === 0 || memberCheck.rows[0].role !== 'admin') {
        return reply.code(403).send({ error: 'Only room admins can remove other members' });
      }
    }

    await app.pg.query(
      'DELETE FROM room_members WHERE room_id = $1 AND user_id = $2',
      [roomId, userId]
    );

    return { success: true };
  });
}