import { FastifyInstance } from 'fastify';
import { z } from 'zod';

const CreateModelSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  kind: z.enum(['default', 'reasoning', 'research']),
  baseUrl: z.string().url(),
  enabled: z.boolean().default(true),
  extraJson: z.record(z.any()).optional(),
});

const UpdateModelSchema = z.object({
  displayName: z.string().min(1).optional(),
  kind: z.enum(['default', 'reasoning', 'research']).optional(),
  baseUrl: z.string().url().optional(),
  enabled: z.boolean().optional(),
  extraJson: z.record(z.any()).optional(),
});

const RoomModelPolicySchema = z.object({
  defaultModelId: z.string().optional(),
  reasoningModelId: z.string().optional(),
  researchModelId: z.string().optional(),
  allowedModelIds: z.array(z.string()).optional(),
});

export async function modelRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.authenticate);

  app.get('/', async (request, reply) => {
    const userRole = (request.user as any).role;

    if (userRole !== 'admin') {
      const result = await app.pg.query(
        'SELECT id, display_name, kind FROM ai_models WHERE enabled = true'
      );
      return { models: result.rows };
    }

    const result = await app.pg.query('SELECT * FROM ai_models ORDER BY kind, display_name');
    return { models: result.rows };
  });

  app.post('/', async (request, reply) => {
    const userRole = (request.user as any).role;

    if (userRole !== 'admin') {
      return reply.code(403).send({ error: 'Only admins can create models' });
    }

    try {
      const model = CreateModelSchema.parse(request.body);

      await app.pg.query(
        `INSERT INTO ai_models (id, display_name, kind, base_url, enabled, extra_json)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          model.id,
          model.displayName,
          model.kind,
          model.baseUrl,
          model.enabled,
          JSON.stringify(model.extraJson || {}),
        ]
      );

      return { success: true, modelId: model.id };
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.code(400).send({ error: error.errors });
      }
      throw error;
    }
  });

  app.patch('/:modelId', async (request, reply) => {
    const { modelId } = request.params as { modelId: string };
    const userRole = (request.user as any).role;

    if (userRole !== 'admin') {
      return reply.code(403).send({ error: 'Only admins can update models' });
    }

    try {
      const updates = UpdateModelSchema.parse(request.body);
      const setClauses = [];
      const values = [];
      let paramCount = 1;

      if (updates.displayName !== undefined) {
        setClauses.push(`display_name = $${paramCount++}`);
        values.push(updates.displayName);
      }

      if (updates.kind !== undefined) {
        setClauses.push(`kind = $${paramCount++}`);
        values.push(updates.kind);
      }

      if (updates.baseUrl !== undefined) {
        setClauses.push(`base_url = $${paramCount++}`);
        values.push(updates.baseUrl);
      }

      if (updates.enabled !== undefined) {
        setClauses.push(`enabled = $${paramCount++}`);
        values.push(updates.enabled);
      }

      if (updates.extraJson !== undefined) {
        setClauses.push(`extra_json = $${paramCount++}`);
        values.push(JSON.stringify(updates.extraJson));
      }

      if (setClauses.length === 0) {
        return reply.code(400).send({ error: 'No updates provided' });
      }

      values.push(modelId);
      await app.pg.query(
        `UPDATE ai_models SET ${setClauses.join(', ')} WHERE id = $${paramCount}`,
        values
      );

      return { success: true };
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.code(400).send({ error: error.errors });
      }
      throw error;
    }
  });

  app.post('/sync-openwebui', async (request, reply) => {
    const userRole = (request.user as any).role;

    if (userRole !== 'admin') {
      return reply.code(403).send({ error: 'Only admins can sync models' });
    }

    const openWebUIUrl = process.env.OPENAI_BASE_URL || 'http://localhost:3008/v1';

    try {
      const response = await fetch(`${openWebUIUrl}/models`, {
        headers: {
          Authorization: `Bearer ${process.env.OPENAI_API_KEY || 'local'}`,
        },
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch models: ${response.statusText}`);
      }

      const data = await response.json();
      const models = data.data || [];

      for (const model of models) {
        const kind = model.id.includes('reason') ? 'reasoning' :
                     model.id.includes('research') || model.id.includes('long') ? 'research' :
                     'default';

        await app.pg.query(
          `INSERT INTO ai_models (id, display_name, kind, base_url, enabled, extra_json)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           kind = EXCLUDED.kind,
           base_url = EXCLUDED.base_url`,
          [
            model.id,
            model.id,
            kind,
            openWebUIUrl,
            true,
            JSON.stringify(model),
          ]
        );
      }

      return { success: true, synced: models.length };
    } catch (error) {
      app.log.error(error);
      return reply.code(500).send({ error: 'Failed to sync models' });
    }
  });

  app.get('/room/:roomId/policy', async (request, reply) => {
    const { roomId } = request.params as { roomId: string };
    const userId = (request.user as any).id;

    const memberCheck = await app.pg.query(
      'SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2',
      [roomId, userId]
    );

    if (memberCheck.rows.length === 0) {
      return reply.code(403).send({ error: 'Not a member of this room' });
    }

    const result = await app.pg.query(
      'SELECT * FROM room_model_policies WHERE room_id = $1',
      [roomId]
    );

    if (result.rows.length === 0) {
      return { policy: null };
    }

    return { policy: result.rows[0] };
  });

  app.put('/room/:roomId/policy', async (request, reply) => {
    const { roomId } = request.params as { roomId: string };
    const userId = (request.user as any).id;

    const memberCheck = await app.pg.query(
      'SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2',
      [roomId, userId]
    );

    if (memberCheck.rows.length === 0 || memberCheck.rows[0].role !== 'admin') {
      return reply.code(403).send({ error: 'Only room admins can update model policies' });
    }

    try {
      const policy = RoomModelPolicySchema.parse(request.body);

      await app.pg.query(
        `INSERT INTO room_model_policies
         (room_id, default_model_id, reasoning_model_id, research_model_id, allowed_model_ids)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (room_id) DO UPDATE SET
         default_model_id = EXCLUDED.default_model_id,
         reasoning_model_id = EXCLUDED.reasoning_model_id,
         research_model_id = EXCLUDED.research_model_id,
         allowed_model_ids = EXCLUDED.allowed_model_ids`,
        [
          roomId,
          policy.defaultModelId || null,
          policy.reasoningModelId || null,
          policy.researchModelId || null,
          policy.allowedModelIds || [],
        ]
      );

      return { success: true };
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.code(400).send({ error: error.errors });
      }
      throw error;
    }
  });
}