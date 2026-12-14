import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
import { env } from '../config/env';
import { verifyToken } from '../utils/jwt';
import { User } from '../models/User';
import { Conversation } from '../models/Conversation';
import { Message } from '../models/Message';
import { Notification } from '../models/Notification';
import { CallLog } from '../models/CallLog';
import { AttachmentMetadata, MessageType } from '../types';

interface ActiveCallSession {
  callId: string;
  conversationId: string;
  callerId: string;
  calleeId: string;
  callType: 'voice' | 'video';
  accepted: boolean;
  startedAt: number;
  connectedAt?: number;
}

interface AuthedSocket extends Socket {
  userId?: string;
  username?: string;
}

class SocketManager {
  private io: Server | null = null;
  private userSockets = new Map<string, Set<string>>();
  private activeCallsById = new Map<string, ActiveCallSession>();
  private userActiveCall = new Map<string, string>();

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

      // --- WebRTC Voice & Video Call Signaling ---
      socket.on(
        'call:initiate',
        async (
          payload: {
            callId: string;
            conversationId: string;
            calleeId: string;
            callType: 'voice' | 'video';
            sdpOffer: unknown;
          },
          callback?: (res: { ok: boolean; error?: string; offline?: boolean }) => void
        ) => {
          try {
            if (!payload?.callId || !payload.conversationId || !payload.calleeId) {
              callback?.({ ok: false, error: 'Invalid call request' });
              return;
            }
            if (payload.calleeId === userId) {
              callback?.({ ok: false, error: 'Cannot call yourself' });
              return;
            }

            const conv = await Conversation.findOne({
              _id: payload.conversationId,
              participants: { $all: [userId, payload.calleeId] },
            });
            if (!conv) {
              callback?.({ ok: false, error: 'Conversation not found or access denied' });
              return;
            }

            if (this.userActiveCall.has(userId)) {
              callback?.({ ok: false, error: 'You are already in another call' });
              return;
            }

            if (!this.isUserOnline(payload.calleeId)) {
              await this.recordCallOutcome(
                {
                  callId: payload.callId,
                  conversationId: payload.conversationId,
                  callerId: userId,
                  calleeId: payload.calleeId,
                  callType: payload.callType,
                  accepted: false,
                  startedAt: Date.now(),
                },
                'missed',
                0
              );
              callback?.({ ok: false, offline: true, error: 'User is currently offline' });
              return;
            }

            if (this.userActiveCall.has(payload.calleeId)) {
              await this.recordCallOutcome(
                {
                  callId: payload.callId,
                  conversationId: payload.conversationId,
                  callerId: userId,
                  calleeId: payload.calleeId,
                  callType: payload.callType,
                  accepted: false,
                  startedAt: Date.now(),
                },
                'missed',
                0
              );
              callback?.({ ok: false, error: 'User is busy on another call' });
              return;
            }

            const caller = await User.findById(userId).select(
              'fullName username profilePicture isOnline lastSeen'
            );
            if (!caller) {
              callback?.({ ok: false, error: 'Caller not found' });
              return;
            }

            const session: ActiveCallSession = {
              callId: payload.callId,
              conversationId: payload.conversationId,
              callerId: userId,
              calleeId: payload.calleeId,
              callType: payload.callType,
              accepted: false,
              startedAt: Date.now(),
            };
            this.activeCallsById.set(payload.callId, session);
            this.userActiveCall.set(userId, payload.callId);
            this.userActiveCall.set(payload.calleeId, payload.callId);

            this.io?.to(`user:${payload.calleeId}`).emit('call:incoming', {
              callId: payload.callId,
              conversationId: payload.conversationId,
              callType: payload.callType,
              sdpOffer: payload.sdpOffer,
              caller,
            });

            callback?.({ ok: true });
          } catch (err) {
            callback?.({
              ok: false,
              error: err instanceof Error ? err.message : 'Failed to initiate call',
            });
          }
        }
      );

      socket.on('call:ringing', (payload: { callId: string; callerId: string }) => {
        if (!payload?.callId || !payload.callerId) return;
        this.io?.to(`user:${payload.callerId}`).emit('call:ringing', { callId: payload.callId });
      });

      socket.on(
        'call:accept',
        (payload: { callId: string; callerId: string; sdpAnswer: unknown }) => {
          if (!payload?.callId || !payload.callerId) return;
          const session = this.activeCallsById.get(payload.callId);
          if (!session || session.calleeId !== userId) return;
          session.accepted = true;
          session.connectedAt = Date.now();
          this.io?.to(`user:${payload.callerId}`).emit('call:accepted', {
            callId: payload.callId,
            sdpAnswer: payload.sdpAnswer,
          });
        }
      );

      socket.on(
        'call:decline',
        async (payload: { callId: string; callerId: string }) => {
          if (!payload?.callId) return;
          const session = this.activeCallsById.get(payload.callId);
          if (!session) return;
          this.clearCallSession(session);
          this.io?.to(`user:${session.callerId}`).emit('call:declined', {
            callId: payload.callId,
          });
          await this.recordCallOutcome(session, 'declined', 0);
        }
      );

      socket.on(
        'call:cancel',
        async (payload: { callId: string; missed?: boolean }) => {
          if (!payload?.callId) return;
          const session = this.activeCallsById.get(payload.callId);
          if (!session || session.callerId !== userId) return;
          this.clearCallSession(session);
          this.io?.to(`user:${session.calleeId}`).emit('call:cancelled', {
            callId: payload.callId,
          });
          await this.recordCallOutcome(session, payload.missed ? 'missed' : 'cancelled', 0);
        }
      );

      socket.on(
        'call:end',
        async (payload: { callId: string; durationSeconds?: number }) => {
          if (!payload?.callId) return;
          const session = this.activeCallsById.get(payload.callId);
          if (!session) return;
          if (session.callerId !== userId && session.calleeId !== userId) return;
          const peerId = session.callerId === userId ? session.calleeId : session.callerId;
          this.clearCallSession(session);
          this.io?.to(`user:${peerId}`).emit('call:ended', { callId: payload.callId });

          const elapsed = session.connectedAt
            ? Math.max(1, Math.round((Date.now() - session.connectedAt) / 1000))
            : payload.durationSeconds || 0;
          await this.recordCallOutcome(session, session.accepted ? 'completed' : 'cancelled', elapsed);
        }
      );

      socket.on(
        'call:ice-candidate',
        (payload: { callId: string; targetUserId: string; candidate: unknown }) => {
          if (!payload?.callId || !payload.targetUserId || !payload.candidate) return;
          this.io?.to(`user:${payload.targetUserId}`).emit('call:ice-candidate', {
            callId: payload.callId,
            fromUserId: userId,
            candidate: payload.candidate,
          });
        }
      );

      socket.on(
        'call:media-state',
        (payload: {
          callId: string;
          targetUserId: string;
          audioEnabled: boolean;
          videoEnabled: boolean;
          screenSharing: boolean;
        }) => {
          if (!payload?.callId || !payload.targetUserId) return;
          this.io?.to(`user:${payload.targetUserId}`).emit('call:media-state', {
            callId: payload.callId,
            audioEnabled: payload.audioEnabled,
            videoEnabled: payload.videoEnabled,
            screenSharing: payload.screenSharing,
          });
        }
      );

      socket.on(
        'call:renegotiate',
        (payload: {
          callId: string;
          targetUserId: string;
          sdpOffer: unknown;
          callType?: 'voice' | 'video';
        }) => {
          if (!payload?.callId || !payload.targetUserId || !payload.sdpOffer) return;
          const session = this.activeCallsById.get(payload.callId);
          if (session && payload.callType) {
            session.callType = payload.callType;
          }
          this.io?.to(`user:${payload.targetUserId}`).emit('call:renegotiate', {
            callId: payload.callId,
            fromUserId: userId,
            sdpOffer: payload.sdpOffer,
            callType: payload.callType,
          });
        }
      );

      socket.on(
        'call:renegotiate-answer',
        (payload: { callId: string; targetUserId: string; sdpAnswer: unknown }) => {
          if (!payload?.callId || !payload.targetUserId || !payload.sdpAnswer) return;
          this.io?.to(`user:${payload.targetUserId}`).emit('call:renegotiate-answer', {
            callId: payload.callId,
            fromUserId: userId,
            sdpAnswer: payload.sdpAnswer,
          });
        }
      );

      socket.on('disconnect', async () => {
        const current = this.userSockets.get(userId);
        if (current) {
          current.delete(socket.id);
          if (current.size === 0) {
            this.userSockets.delete(userId);
            const activeCallId = this.userActiveCall.get(userId);
            if (activeCallId) {
              const session = this.activeCallsById.get(activeCallId);
              if (session) {
                const peerId = session.callerId === userId ? session.calleeId : session.callerId;
                this.clearCallSession(session);
                this.io?.to(`user:${peerId}`).emit('call:ended', { callId: session.callId });
                const elapsed = session.connectedAt
                  ? Math.max(1, Math.round((Date.now() - session.connectedAt) / 1000))
                  : 0;
                await this.recordCallOutcome(
                  session,
                  session.accepted ? 'completed' : 'missed',
                  elapsed
                );
              }
            }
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

  private clearCallSession(session: ActiveCallSession): void {
    this.activeCallsById.delete(session.callId);
    if (this.userActiveCall.get(session.callerId) === session.callId) {
      this.userActiveCall.delete(session.callerId);
    }
    if (this.userActiveCall.get(session.calleeId) === session.callId) {
      this.userActiveCall.delete(session.calleeId);
    }
  }

  private async recordCallOutcome(
    session: ActiveCallSession,
    status: 'completed' | 'missed' | 'declined' | 'cancelled',
    durationSeconds: number
  ): Promise<void> {
    try {
      const existing = await CallLog.findOne({ callId: session.callId });
      if (existing) return;

      await CallLog.create({
        callId: session.callId,
        conversationId: session.conversationId,
        callerId: session.callerId,
        calleeId: session.calleeId,
        callType: session.callType,
        status,
        durationSeconds,
        startedAt: new Date(session.startedAt),
        endedAt: new Date(),
      });

      const conv = await Conversation.findById(session.conversationId);
      if (!conv) return;

      const label = session.callType === 'video' ? 'Video call' : 'Voice call';
      const summary =
        status === 'completed'
          ? `${label} • ${Math.floor(durationSeconds / 60)}:${String(durationSeconds % 60).padStart(2, '0')}`
          : status === 'missed'
            ? `Missed ${label.toLowerCase()}`
            : status === 'declined'
              ? `${label} declined`
              : `${label} cancelled`;

      const message = await Message.create({
        conversationId: conv._id,
        senderId: session.callerId,
        messageType: 'call',
        content: summary,
        callInfo: {
          callType: session.callType,
          status,
          durationSeconds,
        },
        status: this.isUserOnline(session.calleeId) ? 'delivered' : 'sent',
        deliveredTo: this.isUserOnline(session.calleeId) ? [session.calleeId] : [],
        readBy: status === 'completed' ? [session.callerId, session.calleeId] : [session.callerId],
      });

      conv.lastMessage = message._id;
      conv.lastMessageAt = message.createdAt;
      conv.deletedBy = [];
      if (status === 'missed') {
        conv.unreadCounts.set(session.calleeId, (conv.unreadCounts.get(session.calleeId) || 0) + 1);
      }
      await conv.save();

      const populated = await Message.findById(message._id).populate(
        'senderId',
        'fullName username profilePicture isOnline lastSeen'
      );

      this.io?.to(`conversation:${conv._id.toString()}`).emit('message:new', populated);
      this.io?.to(`user:${session.callerId}`).emit('conversation:updated', {
        conversationId: conv._id.toString(),
      });
      this.io?.to(`user:${session.calleeId}`).emit('conversation:updated', {
        conversationId: conv._id.toString(),
      });

      if (status === 'missed') {
        const caller = await User.findById(session.callerId).select('username fullName');
        const notif = await Notification.create({
          userId: session.calleeId,
          type: 'call',
          conversationId: conv._id,
          senderId: session.callerId,
          message: `Missed ${session.callType} call from ${caller?.fullName || caller?.username || 'Someone'}`,
        });
        const populatedNotif = await Notification.findById(notif._id)
          .populate('senderId', 'fullName username profilePicture')
          .populate('conversationId', 'type groupName');
        this.io?.to(`user:${session.calleeId}`).emit('notification:new', populatedNotif);
      }
    } catch (err) {
      console.error('[Socket] recordCallOutcome error:', err);
    }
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
