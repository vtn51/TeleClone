import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuth } from './AuthContext';
import { Conversation, Message, NotificationItem } from '@/types';

interface TypingEntry {
  userId: string;
  username: string;
}

interface SocketContextValue {
  socket: Socket | null;
  isConnected: boolean;
  typingMap: Record<string, TypingEntry[]>;
  emitTypingStart: (conversationId: string) => void;
  emitTypingStop: (conversationId: string) => void;
  markReadSocket: (conversationId: string) => void;
  joinConversation: (conversationId: string) => void;
}

const SocketContext = createContext<SocketContextValue | undefined>(undefined);

const SOCKET_URL =
  (import.meta.env.VITE_SOCKET_URL as string | undefined) || window.location.origin;

export const SocketProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [typingMap, setTypingMap] = useState<Record<string, TypingEntry[]>>({});
  const typingTimers = useRef<Record<string, number>>({});

  useEffect(() => {
    if (!token || !user) {
      if (socket) {
        socket.disconnect();
        setSocket(null);
        setIsConnected(false);
      }
      return;
    }

    const s = io(SOCKET_URL, {
      auth: { token },
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });

    s.on('connect', () => {
      setIsConnected(true);
    });

    s.on('disconnect', () => {
      setIsConnected(false);
    });

    s.on('message:new', (msg: Message) => {
      queryClient.setQueriesData<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(
        { queryKey: ['messages', msg.conversationId] },
        (prev) => {
          if (!prev) return prev;
          if (prev.messages.some((m) => m._id === msg._id)) return prev;
          return {
            ...prev,
            messages: [...prev.messages, msg],
          };
        }
      );
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
    });

    s.on('message:updated', (msg: Message) => {
      queryClient.setQueriesData<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(
        { queryKey: ['messages', msg.conversationId] },
        (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            messages: prev.messages.map((m) => (m._id === msg._id ? msg : m)),
          };
        }
      );
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
    });

    s.on(
      'message:deleted',
      (payload: { messageId: string; conversationId: string; scope: 'me' | 'everyone' }) => {
        queryClient.setQueriesData<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(
          { queryKey: ['messages', payload.conversationId] },
          (prev) => {
            if (!prev) return prev;
            if (payload.scope === 'me') {
              return {
                ...prev,
                messages: prev.messages.filter((m) => m._id !== payload.messageId),
              };
            }
            return {
              ...prev,
              messages: prev.messages.map((m) =>
                m._id === payload.messageId
                  ? {
                      ...m,
                      isDeletedForEveryone: true,
                      content: 'This message was deleted',
                      attachments: [],
                    }
                  : m
              ),
            };
          }
        );
        queryClient.invalidateQueries({ queryKey: ['conversations'] });
      }
    );

    s.on(
      'message:reaction',
      (payload: {
        messageId: string;
        conversationId: string;
        reactions: Message['reactions'];
      }) => {
        queryClient.setQueriesData<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(
          { queryKey: ['messages', payload.conversationId] },
          (prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              messages: prev.messages.map((m) =>
                m._id === payload.messageId ? { ...m, reactions: payload.reactions } : m
              ),
            };
          }
        );
      }
    );

    s.on(
      'message:status',
      (payload: {
        conversationId: string;
        messageId?: string;
        messageIds?: string[];
        status: Message['status'];
      }) => {
        const targetIds = new Set(
          payload.messageIds || (payload.messageId ? [payload.messageId] : [])
        );
        queryClient.setQueriesData<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(
          { queryKey: ['messages', payload.conversationId] },
          (prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              messages: prev.messages.map((m) =>
                targetIds.has(m._id) ? { ...m, status: payload.status } : m
              ),
            };
          }
        );
      }
    );

    s.on(
      'typing:update',
      (payload: { conversationId: string; userId: string; username: string; isTyping: boolean }) => {
        if (payload.userId === user._id) return;
        const timerKey = `${payload.conversationId}:${payload.userId}`;
        if (typingTimers.current[timerKey]) {
          window.clearTimeout(typingTimers.current[timerKey]);
        }

        setTypingMap((prev) => {
          const list = prev[payload.conversationId] || [];
          if (!payload.isTyping) {
            return {
              ...prev,
              [payload.conversationId]: list.filter((u) => u.userId !== payload.userId),
            };
          }
          if (list.some((u) => u.userId === payload.userId)) return prev;
          return {
            ...prev,
            [payload.conversationId]: [
              ...list,
              { userId: payload.userId, username: payload.username },
            ],
          };
        });

        if (payload.isTyping) {
          typingTimers.current[timerKey] = window.setTimeout(() => {
            setTypingMap((prev) => ({
              ...prev,
              [payload.conversationId]: (prev[payload.conversationId] || []).filter(
                (u) => u.userId !== payload.userId
              ),
            }));
          }, 4000);
        }
      }
    );

    s.on('user:status', (payload: { userId: string; isOnline: boolean; lastSeen: string }) => {
      const updateList = (convs?: Conversation[]) =>
        convs?.map((c) => ({
          ...c,
          participants: c.participants.map((p) =>
            p._id === payload.userId
              ? { ...p, isOnline: payload.isOnline, lastSeen: payload.lastSeen }
              : p
          ),
        }));

      queryClient.setQueryData<Conversation[]>(['conversations', false], updateList);
      queryClient.setQueryData<Conversation[]>(['conversations', true], updateList);
      queryClient.invalidateQueries({ queryKey: ['conversation'] });
      queryClient.invalidateQueries({ queryKey: ['contacts'] });
      queryClient.invalidateQueries({ queryKey: ['user-profile'] });
    });

    s.on(
      'user:updated',
      (payload: {
        userId: string;
        fullName?: string;
        username?: string;
        bio?: string;
        profilePicture?: string;
      }) => {
        const updateUserList = (convs?: Conversation[]) =>
          convs?.map((c) => ({
            ...c,
            participants: c.participants.map((p) =>
              p._id === payload.userId
                ? {
                    ...p,
                    ...(payload.fullName !== undefined ? { fullName: payload.fullName } : {}),
                    ...(payload.username !== undefined ? { username: payload.username } : {}),
                    ...(payload.bio !== undefined ? { bio: payload.bio } : {}),
                    ...(payload.profilePicture !== undefined
                      ? { profilePicture: payload.profilePicture }
                      : {}),
                  }
                : p
            ),
          }));

        queryClient.setQueryData<Conversation[]>(['conversations', false], updateUserList);
        queryClient.setQueryData<Conversation[]>(['conversations', true], updateUserList);
        queryClient.invalidateQueries({ queryKey: ['conversation'] });
        queryClient.invalidateQueries({ queryKey: ['contacts'] });
        queryClient.invalidateQueries({ queryKey: ['user-profile', payload.userId] });
        queryClient.invalidateQueries({ queryKey: ['calls'] });
        queryClient.invalidateQueries({ queryKey: ['messages'] });
      }
    );

    s.on('conversation:updated', (payload: { conversationId: string }) => {
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      queryClient.invalidateQueries({ queryKey: ['conversation', payload.conversationId] });
    });

    s.on('conversation:deleted', (payload: { conversationId: string }) => {
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      queryClient.removeQueries({ queryKey: ['messages', payload.conversationId] });
    });

    s.on('notification:new', (notif: NotificationItem) => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      if (user.notificationSettings?.preview !== false) {
        toast.info(notif.message, { duration: 3500 });
      }
    });

    setSocket(s);

    return () => {
      s.disconnect();
      setSocket(null);
      setIsConnected(false);
    };
  }, [token, user?._id]);

  const value = useMemo<SocketContextValue>(
    () => ({
      socket,
      isConnected,
      typingMap,
      emitTypingStart: (conversationId: string) => {
        socket?.emit('typing:start', { conversationId });
      },
      emitTypingStop: (conversationId: string) => {
        socket?.emit('typing:stop', { conversationId });
      },
      markReadSocket: (conversationId: string) => {
        socket?.emit('message:read', { conversationId });
      },
      joinConversation: (conversationId: string) => {
        socket?.emit('conversation:join', conversationId);
      },
    }),
    [socket, isConnected, typingMap]
  );

  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
};

export function useSocket() {
  const ctx = useContext(SocketContext);
  if (!ctx) throw new Error('useSocket must be used inside SocketProvider');
  return ctx;
}
