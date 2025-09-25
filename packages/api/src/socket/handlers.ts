import { Server, Socket } from 'socket.io';
import { FastifyInstance } from 'fastify';
import jwt from 'jsonwebtoken';

interface AuthenticatedSocket extends Socket {
  userId?: string;
  userEmail?: string;
  userRole?: string;
}

export function setupSocketHandlers(io: Server, app: FastifyInstance) {
  io.use(async (socket: AuthenticatedSocket, next) => {
    try {
      const token = socket.handshake.auth.token;
      if (!token) {
        return next(new Error('Authentication required'));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'change-me-in-production') as any;
      socket.userId = decoded.id;
      socket.userEmail = decoded.email;
      socket.userRole = decoded.role;

      next();
    } catch (err) {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', async (socket: AuthenticatedSocket) => {
    console.log(`User ${socket.userId} connected`);

    socket.on('join-room', async (roomId: string) => {
      if (!socket.userId) return;

      const memberCheck = await app.pg.query(
        'SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2',
        [roomId, socket.userId]
      );

      if (memberCheck.rows.length === 0) {
        socket.emit('error', { message: 'Not a member of this room' });
        return;
      }

      socket.join(roomId);
      socket.emit('joined-room', { roomId });

      io.to(roomId).emit('user-joined', {
        userId: socket.userId,
        userEmail: socket.userEmail,
      });
    });

    socket.on('leave-room', (roomId: string) => {
      socket.leave(roomId);
      socket.emit('left-room', { roomId });

      io.to(roomId).emit('user-left', {
        userId: socket.userId,
        userEmail: socket.userEmail,
      });
    });

    socket.on('typing', (data: { roomId: string; isTyping: boolean }) => {
      socket.to(data.roomId).emit('user-typing', {
        userId: socket.userId,
        isTyping: data.isTyping,
      });
    });

    socket.on('disconnect', () => {
      console.log(`User ${socket.userId} disconnected`);
    });
  });
}