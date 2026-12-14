import axios from 'axios';
import { Attachment, CallLogItem, Conversation, Message, NotificationItem, User } from '@/types';

const baseURL = (import.meta.env.VITE_API_URL as string | undefined) || '/api';

export const api = axios.create({
  baseURL,
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('teleclone_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const message =
      error?.response?.data?.message || error?.message || 'An unexpected error occurred';
    return Promise.reject(new Error(message));
  }
);

export const authApi = {
  register: async (formData: FormData) => {
    const { data } = await api.post<{ success: boolean; token: string; user: User }>(
      '/auth/register',
      formData
    );
    return data;
  },
  login: async (payload: { identifier: string; password: string }) => {
    const { data } = await api.post<{ success: boolean; token: string; user: User }>(
      '/auth/login',
      payload
    );
    return data;
  },
  logout: async () => {
    const { data } = await api.post<{ success: boolean }>('/auth/logout');
    return data;
  },
  getMe: async () => {
    const { data } = await api.get<{ success: boolean; user: User }>('/auth/me');
    return data.user;
  },
  forgotPassword: async (email: string) => {
    const { data } = await api.post<{
      success: boolean;
      message: string;
      devResetToken?: string;
    }>('/auth/forgot-password', { email });
    return data;
  },
  resetPassword: async (payload: { token: string; newPassword: string }) => {
    const { data } = await api.post<{ success: boolean; message: string }>(
      '/auth/reset-password',
      payload
    );
    return data;
  },
  changePassword: async (payload: { currentPassword: string; newPassword: string }) => {
    const { data } = await api.put<{ success: boolean; message: string }>(
      '/auth/change-password',
      payload
    );
    return data;
  },
};

export const userApi = {
  searchUsers: async (q: string) => {
    const { data } = await api.get<{ success: boolean; users: User[] }>('/users/search', {
      params: { q },
    });
    return data.users;
  },
  getContacts: async () => {
    const { data } = await api.get<{ success: boolean; contacts: User[] }>('/users/contacts');
    return data.contacts;
  },
  addContact: async (userId: string) => {
    const { data } = await api.post<{ success: boolean; contact: User }>(
      `/users/contacts/${userId}`
    );
    return data.contact;
  },
  removeContact: async (userId: string) => {
    await api.delete(`/users/contacts/${userId}`);
  },
  getProfile: async (userId: string) => {
    const { data } = await api.get<{
      success: boolean;
      user: User;
      isContact: boolean;
      commonGroups: Conversation[];
    }>(`/users/${userId}`);
    return data;
  },
  updateProfile: async (payload: {
    fullName?: string;
    username?: string;
    phoneNumber?: string;
    bio?: string;
  }) => {
    const { data } = await api.put<{ success: boolean; user: User }>('/users/profile', payload);
    return data.user;
  },
  uploadAvatar: async (file: File) => {
    const fd = new FormData();
    fd.append('avatar', file);
    const { data } = await api.post<{ success: boolean; profilePicture: string; user: User }>(
      '/users/avatar',
      fd
    );
    return data;
  },
  updateSettings: async (payload: Record<string, unknown>) => {
    const { data } = await api.put<{ success: boolean; user: User }>('/users/settings', payload);
    return data.user;
  },
};

export const conversationApi = {
  list: async (archived = false) => {
    const { data } = await api.get<{ success: boolean; conversations: Conversation[] }>(
      '/conversations',
      { params: { archived } }
    );
    return data.conversations;
  },
  getById: async (id: string) => {
    const { data } = await api.get<{ success: boolean; conversation: Conversation }>(
      `/conversations/${id}`
    );
    return data.conversation;
  },
  createPrivate: async (recipientId: string) => {
    const { data } = await api.post<{ success: boolean; conversation: Conversation }>(
      '/conversations/private',
      { recipientId }
    );
    return data.conversation;
  },
  getSavedMessages: async () => {
    const { data } = await api.post<{ success: boolean; conversation: Conversation }>(
      '/conversations/saved'
    );
    return data.conversation;
  },
  pinMessage: async (id: string, messageId: string | null) => {
    const { data } = await api.patch<{ success: boolean; conversation: Conversation }>(
      `/conversations/${id}/pin-message`,
      { messageId }
    );
    return data.conversation;
  },
  clearMessages: async (id: string) => {
    await api.delete(`/conversations/${id}/messages`);
  },
  createGroup: async (formData: FormData) => {
    const { data } = await api.post<{ success: boolean; conversation: Conversation }>(
      '/conversations/group',
      formData
    );
    return data.conversation;
  },
  updateGroup: async (id: string, formData: FormData) => {
    const { data } = await api.put<{ success: boolean; conversation: Conversation }>(
      `/conversations/${id}`,
      formData
    );
    return data.conversation;
  },
  addMembers: async (id: string, memberIds: string[]) => {
    const { data } = await api.post<{ success: boolean; conversation: Conversation }>(
      `/conversations/${id}/members`,
      { memberIds }
    );
    return data.conversation;
  },
  removeMember: async (id: string, userId: string) => {
    const { data } = await api.delete<{ success: boolean; conversation: Conversation }>(
      `/conversations/${id}/members/${userId}`
    );
    return data.conversation;
  },
  setAdmin: async (id: string, userId: string, makeAdmin: boolean) => {
    const url = `/conversations/${id}/admins/${userId}`;
    const { data } = makeAdmin
      ? await api.post<{ success: boolean; conversation: Conversation }>(url)
      : await api.delete<{ success: boolean; conversation: Conversation }>(url);
    return data.conversation;
  },
  leaveGroup: async (id: string) => {
    await api.post(`/conversations/${id}/leave`);
  },
  deleteConversation: async (id: string) => {
    await api.delete(`/conversations/${id}`);
  },
  togglePin: async (id: string) => {
    const { data } = await api.patch<{ success: boolean; pinned: boolean }>(
      `/conversations/${id}/pin`
    );
    return data.pinned;
  },
  toggleArchive: async (id: string) => {
    const { data } = await api.patch<{ success: boolean; archived: boolean }>(
      `/conversations/${id}/archive`
    );
    return data.archived;
  },
  toggleMute: async (id: string) => {
    const { data } = await api.patch<{ success: boolean; muted: boolean }>(
      `/conversations/${id}/mute`
    );
    return data.muted;
  },
};

export const messageApi = {
  list: async (conversationId: string, params?: { before?: string; search?: string; limit?: number }) => {
    const { data } = await api.get<{
      success: boolean;
      messages: Message[];
      hasMore: boolean;
      nextCursor: string | null;
    }>(`/messages/${conversationId}`, { params });
    return data;
  },
  uploadFiles: async (files: File[], messageType?: string, duration?: number) => {
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f));
    if (messageType) fd.append('messageType', messageType);
    if (duration !== undefined) fd.append('duration', String(duration));
    const { data } = await api.post<{
      success: boolean;
      attachments: Attachment[];
      suggestedMessageType: Message['messageType'];
    }>('/messages/upload', fd);
    return data;
  },
  send: async (payload: {
    conversationId: string;
    messageType?: Message['messageType'];
    content?: string;
    replyTo?: string | null;
    attachments?: Attachment[];
    poll?: {
      question: string;
      options: string[];
      allowsMultipleAnswers?: boolean;
    };
  }) => {
    const { data } = await api.post<{ success: boolean; message: Message }>('/messages', payload);
    return data.message;
  },
  votePoll: async (id: string, optionIndexes: number[]) => {
    const { data } = await api.post<{ success: boolean; message: Message }>(
      `/messages/${id}/vote`,
      { optionIndexes }
    );
    return data.message;
  },
  edit: async (id: string, content: string) => {
    const { data } = await api.patch<{ success: boolean; message: Message }>(`/messages/${id}`, {
      content,
    });
    return data.message;
  },
  remove: async (id: string, scope: 'me' | 'everyone') => {
    await api.delete(`/messages/${id}`, { params: { scope } });
  },
  react: async (id: string, emoji: string) => {
    const { data } = await api.post<{ success: boolean; reactions: Message['reactions'] }>(
      `/messages/${id}/react`,
      { emoji }
    );
    return data.reactions;
  },
  forward: async (id: string, targetConversationIds: string[]) => {
    const { data } = await api.post<{ success: boolean; messages: Message[] }>(
      `/messages/${id}/forward`,
      { targetConversationIds }
    );
    return data.messages;
  },
  markRead: async (conversationId: string) => {
    await api.post(`/messages/read/${conversationId}`);
  },
};

export const searchApi = {
  global: async (q: string) => {
    const { data } = await api.get<{
      success: boolean;
      users: User[];
      conversations: Conversation[];
      messages: Array<Message & { conversationId: Conversation }>;
    }>('/search', { params: { q } });
    return data;
  },
};

export const notificationApi = {
  list: async () => {
    const { data } = await api.get<{
      success: boolean;
      notifications: NotificationItem[];
      unreadCount: number;
    }>('/notifications');
    return data;
  },
  markRead: async (id: string) => {
    await api.patch(`/notifications/${id}/read`);
  },
  markAllRead: async () => {
    await api.patch('/notifications/read-all');
  },
  remove: async (id: string) => {
    await api.delete(`/notifications/${id}`);
  },
};

export const callApi = {
  getIceServers: async () => {
    const { data } = await api.get<{ success: boolean; iceServers: RTCIceServer[] }>(
      '/calls/ice-servers'
    );
    return data.iceServers;
  },
  list: async () => {
    const { data } = await api.get<{ success: boolean; calls: CallLogItem[] }>('/calls');
    return data.calls;
  },
  remove: async (id: string) => {
    await api.delete(`/calls/${id}`);
  },
};
