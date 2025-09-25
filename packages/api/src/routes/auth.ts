import { FastifyInstance } from 'fastify';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';

const RegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(1),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

export async function authRoutes(app: FastifyInstance) {
  app.post('/register', async (request, reply) => {
    try {
      const { email, password, name } = RegisterSchema.parse(request.body);

      const existingUser = await app.pg.query(
        'SELECT id FROM users WHERE email = $1',
        [email]
      );

      if (existingUser.rows.length > 0) {
        return reply.code(400).send({ error: 'User already exists' });
      }

      const hashedPassword = await bcrypt.hash(password, 10);
      const userId = uuidv4();

      await app.pg.query(
        `INSERT INTO users (id, email, password_hash, name, role, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [userId, email, hashedPassword, name, 'member', new Date()]
      );

      const token = app.jwt.sign({ id: userId, email, role: 'member' });

      return { token, user: { id: userId, email, name, role: 'member' } };
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.code(400).send({ error: error.errors });
      }
      throw error;
    }
  });

  app.post('/login', async (request, reply) => {
    try {
      const { email, password } = LoginSchema.parse(request.body);

      const result = await app.pg.query(
        'SELECT id, email, name, role, password_hash FROM users WHERE email = $1',
        [email]
      );

      if (result.rows.length === 0) {
        return reply.code(401).send({ error: 'Invalid credentials' });
      }

      const user = result.rows[0];
      const validPassword = await bcrypt.compare(password, user.password_hash);

      if (!validPassword) {
        return reply.code(401).send({ error: 'Invalid credentials' });
      }

      const token = app.jwt.sign({
        id: user.id,
        email: user.email,
        role: user.role
      });

      return {
        token,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role
        }
      };
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.code(400).send({ error: error.errors });
      }
      throw error;
    }
  });

  app.get('/me', { preHandler: [app.authenticate] }, async (request) => {
    const result = await app.pg.query(
      'SELECT id, email, name, role FROM users WHERE id = $1',
      [(request.user as any).id]
    );

    if (result.rows.length === 0) {
      throw new Error('User not found');
    }

    return { user: result.rows[0] };
  });
}