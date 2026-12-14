import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
import { env } from '../config/env';
import { verifyToken } from '../utils/jwt';
import { User } from '../models/User';
import { Conversation } from '../models/Conversation';
import { Message } from '../models/Message';
import { Notification } from '../models/Notification';
import { AttachmentMetadata, MessageType } from '../types';

interface AuthedSocket extends Socket {
  userId?: string;
  username?: string;
}

class SocketManager {
  private io: Server | null = null;
  private userSockets = new Map<string, Set<string>>();

  init(httpServer: HttpServer): Server {
    const allowedOrigins = env.clientUrl.split(',').map((s) => s.trim());
    this.io = new Server(httpServer, {
      cors: {
        origin: allowedOrigins.includes('*') ? true : allowedOrigins,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
        credentials: true,
      },
      pingTimeout: 20000,
      pingInterval: 25000,
    });

    this.io.use(async (socket: AuthedSocket, next) => {
      try {
        const token =
          (socket.handshake.auth?.token as string | undefined) ||
          socket.handshake.headers.authorization?.replace('Bearer ', '');

        if (!token) {
          next(new Error('Authentication error: token missing'));
          return;
        }

        const decoded = verifyToken(token);
        const user = await User.findById(decoded.userId).select('_id username');
        if (!user) {
          next(new Error('Authentication error: user not found'));
          return;
        }

        socket.userId = user._id.toString();
        socket.username = user.username;
        next();
      } catch {
        next(new Error('Authentication error: invalid token'));
      }
    });

    this.io.on('connection', async (socket: AuthedSocket) => {
      const userId = socket.userId;
      if (!userId) {
        socket.disconnect(true);
        return;
      }

      const sockets = this.userSockets.get(userId) || new Set<string>();
      const wasOffline = sockets.size === 0;
      sockets.add(socket.id);
      this.userSockets.set(userId, sockets);

      socket.join(`user:${userId}`);

      try {
        const userConvs = await Conversation.find({ participants: userId }).select('_id');
        for (const conv of userConvs) {
          socket.join(`conversation:${conv._id.toString()}`);
        }

        if (wasOffline) {
          await User.findByIdAndUpdate(userId, { isOnline: true, lastSeen: new Date() });
          this.io?.emit('user:status', {
            userId,
            isOnline: true,
            lastSeen: new Date().toISOString(),
          });
        }

        // Mark pending sent messages addressed to this user as delivered
        const convIds = userConvs.map((c) => c._id);
        if (convIds.length > 0) {
          const pendingMsgs = await Message.find({
            conversationId: { $in: convIds },
            senderId: { $ne: userId },
            status: 'sent',
          }).select('_id conversationId senderId');

          if (pendingMsgs.length > 0) {
            const msgIds = pendingMsgs.map((m) => m._id);
            await Message.updateMany(
              { _id: { $in: msgIds } },
              { $set: { status: 'delivered' }, $addToSet: { deliveredTo: userId } }
            );
            for (const m of pendingMsgs) {
              this.io?.to(`conversation:${m.conversationId.toString()}`).emit('message:status', {
                messageId: m._id.toString(),
                conversationId: m.conversationId.toString(),
                status: 'delivered',
              });
            }
          }
        }
      } catch (err) {
        console.error('[Socket] Connection setup error:', err);
      }

      socket.on('conversation:join', async (conversationId: string) => {
        if (!conversationId) return;
        const isMember = await Conversation.exists({
          _id: conversationId,
          participants: userId,
        });
        if (isMember) {
          socket.join(`conversation:${conversationId}`);
        }
      });

      socket.on('conversation:leave', (conversationId: string) => {
        if (conversationId) {
          socket.leave(`conversation:${conversationId}`);
        }
      });

      socket.on('typing:start', async (payload: { conversationId: string }) => {
        if (!payload?.conversationId) return;
        const isMember = await Conversation.exists({
          _id: payload.conversationId,
          participants: userId,
        });
        if (!isMember) return;
        socket.to(`conversation:${payload.conversationId}`).emit('typing:update', {
          conversationId: payload.conversationId,
          userId,
          username: socket.username,
          isTyping: true,
        });
      });

      socket.on('typing:stop', async (payload: { conversationId: string }) => {
        if (!payload?.conversationId) return;
        socket.to(`conversation:${payload.conversationId}`).emit('typing:update', {
          conversationId: payload.conversationId,
          userId,
          username: socket.username,
          isTyping: false,
        });
      });

      socket.on(
        'message:send',
        async (
          payload: {
            conversationId: string;
            messageType?: MessageType;
            content?: string;
            replyTo?: string;
            attachments?: AttachmentMetadata[];
          },
          callback?: (res: { ok: boolean; message?: unknown; error?: string }) => void
        ) => {
          try {
            const conv = await Conversation.findOne({
              _id: payload.conversationId,
              participants: userId,
            });
            if (!conv) {
              callback?.({ ok: false, error: 'Conversation not found or access denied' });
              return;
            }

            const onlineRecipients = conv.participants
              .map((p) => p.toString())
              .filter((pId) => pId !== userId && this.isUserOnline(pId));

            const initialStatus = onlineRecipients.length > 0 ? 'delivered' : 'sent';

            const message = await Message.create({
              conversationId: conv._id,
              senderId: userId,
              messageType: payload.messageType || 'text',
              content: payload.content || '',
              attachments: payload.attachments || [],
              replyTo: payload.replyTo || undefined,
              status: initialStatus,
              deliveredTo: onlineRecipients,
              readBy: [userId],
            });

            conv.lastMessage = message._id;
            conv.lastMessageAt = message.createdAt;
            conv.deletedBy = [];
            for (const participantId of conv.participants) {
              const pStr = participantId.toString();
              if (pStr !== userId) {
                const current = conv.unreadCounts.get(pStr) || 0;
                conv.unreadCounts.set(pStr, current + 1);
              }
            }
            await conv.save();

            const populated = await Message.findById(message._id)
              .populate('senderId', 'fullName username profilePicture isOnline lastSeen')
              .populate({
                path: 'replyTo',
                select: 'content messageType senderId attachments isDeletedForEveryone',
                populate: { path: 'senderId', select: 'fullName username' },
              });

            const convRoom = `conversation:${conv._id.toString()}`;
            this.io?.to(convRoom).emit('message:new', populated);

            for (const pId of conv.participants) {
              const pStr = pId.toString();
              this.io?.to(`user:${pStr}`).emit('conversation:updated', {
                conversationId: conv._id.toString(),
              });
              if (pStr !== userId && !conv.mutedBy.some((m) => m.toString() === pStr)) {
                const previewText =
                  payload.content?.trim() ||
                  (payload.messageType && payload.messageType !== 'text'
                    ? `Sent a ${payload.messageType}`
                    : 'New message');
                const notif = await Notification.create({
                  userId: pStr,
                  type: 'message',
                  conversationId: conv._id,
                  senderId: userId,
                  message: `${socket.username}: ${previewText.slice(0, 120)}`,
                });
                const populatedNotif = await Notification.findById(notif._id)
                  .populate('senderId', 'fullName username profilePicture')
                  .populate('conversationId', 'type groupName');
                this.io?.to(`user:${pStr}`).emit('notification:new', populatedNotif);
              }
            }

            callback?.({ ok: true, message: populated });
          } catch (err) {
            callback?.({
              ok: false,
              error: err instanceof Error ? err.message : 'Failed to send message',
            });
          }
        }
      );

      socket.on('message:read', async (payload: { conversationId: string }) => {
        try {
          if (!payload?.conversationId) return;
          const conv = await Conversation.findOne({
            _id: payload.conversationId,
            participants: userId,
          });
          if (!conv) return;

          const unreadMsgs = await Message.find({
            conversationId: conv._id,
            senderId: { $ne: userId },
            readBy: { $ne: userId },
          }).select('_id');

          if (unreadMsgs.length > 0) {
            const ids = unreadMsgs.map((m) => m._id);
            await Message.updateMany(
              { _id: { $in: ids } },
              {
                $set: { status: 'read' },
                $addToSet: { readBy: userId, deliveredTo: userId },
              }
            );
            this.io?.to(`conversation:${conv._id.toString()}`).emit('message:status', {
              conversationId: conv._id.toString(),
              messageIds: ids.map((i) => i.toString()),
              status: 'read',
              readByUserId: userId,
            });
          }

          conv.unreadCounts.set(userId, 0);
          await conv.save();
          this.io?.to(`user:${userId}`).emit('conversation:updated', {
            conversationId: conv._id.toString(),
          });
        } catch (err) {
          console.error('[Socket] message:read error:', err);
        }
      });

      socket.on('disconnect', async () => {
        const current = this.userSockets.get(userId);
        if (current) {
          current.delete(socket.id);
          if (current.size === 0) {
            this.userSockets.delete(userId);
            const lastSeen = new Date();
            await User.findByIdAndUpdate(userId, { isOnline: false, lastSeen });
            this.io?.emit('user:status', {
              userId,
              isOnline: false,
              lastSeen: lastSeen.toISOString(),
            });
          }
        }
      });
    });

    return this.io;
  }

  getIO(): Server | null {
    return this.io;
  }

  isUserOnline(userId: string): boolean {
    const set = this.userSockets.get(userId);
    return Boolean(set && set.size > 0);
  }

  emitToUser(userId: string, event: string, data: unknown): void {
    this.io?.to(`user:${userId}`).emit(event, data);
  }

  emitToConversation(conversationId: string, event: string, data: unknown): void {
    this.io?.to(`conversation:${conversationId}`).emit(event, data);
  }

  joinUserSocketsToConversation(userId: string, conversationId: string): void {
    const socketIds = this.userSockets.get(userId);
    if (!socketIds || !this.io) return;
    for (const sid of socketIds) {
      const sock = this.io.sockets.sockets.get(sid);
      sock?.join(`conversation:${conversationId}`);
    }
  }
}

export const socketManager = new SocketManager();
