import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Loader2, MessageSquare, Search, Users } from 'lucide-react';
import { toast } from 'sonner';
import { conversationApi, searchApi } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { SubPageLayout } from '@/layouts/SubPageLayout';
import { UserAvatar } from '@/components/UserAvatar';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatConversationTime } from '@/utils/format';

export const SearchResultsPage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQ = searchParams.get('q') || '';
  const [query, setQuery] = useState(initialQ);

  useEffect(() => {
    const q = searchParams.get('q') || '';
    setQuery(q);
  }, [searchParams]);

  const { data, isFetching } = useQuery({
    queryKey: ['global-search', query],
    queryFn: () => searchApi.global(query),
    enabled: query.trim().length > 0,
  });

  const startPrivateMutation = useMutation({
    mutationFn: (userId: string) => conversationApi.createPrivate(userId),
    onSuccess: (conv) => navigate(`/chat/${conv._id}`),
    onError: (err: Error) => toast.error(err.message),
  });

  const users = data?.users || [];
  const conversations = data?.conversations || [];
  const messages = data?.messages || [];

  return (
    <SubPageLayout title="Global Search">
      <div className="space-y-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => {
              const next = e.target.value;
              setQuery(next);
              setSearchParams(next ? { q: next } : {}, { replace: true });
            }}
            placeholder="Search people, usernames, groups, or messages..."
            className="pl-10"
            autoFocus
          />
        </div>

        {!query.trim() ? (
          <div className="rounded-2xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
            Type a keyword above to search across all users, chats, groups, and messages.
          </div>
        ) : isFetching ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-7 w-7 animate-spin text-[#3390EC]" />
          </div>
        ) : (
          <Tabs defaultValue="all">
            <TabsList className="grid w-full grid-cols-4">
              <TabsTrigger value="all">
                All ({users.length + conversations.length + messages.length})
              </TabsTrigger>
              <TabsTrigger value="users">Users ({users.length})</TabsTrigger>
              <TabsTrigger value="chats">Chats ({conversations.length})</TabsTrigger>
              <TabsTrigger value="messages">Messages ({messages.length})</TabsTrigger>
            </TabsList>

            <TabsContent value="all" className="space-y-4">
              <UsersSection
                users={users}
                onOpenUser={(id) => startPrivateMutation.mutate(id)}
                onProfile={(id) => navigate(`/profile/${id}`)}
              />
              <ChatsSection
                conversations={conversations}
                currentUserId={user?._id || ''}
                onOpen={(conv) =>
                  navigate(conv.type === 'group' ? `/group/${conv._id}` : `/chat/${conv._id}`)
                }
              />
              <MessagesSection
                messages={messages}
                onOpen={(msg) =>
                  navigate(
                    msg.conversationId.type === 'group'
                      ? `/group/${msg.conversationId._id}`
                      : `/chat/${msg.conversationId._id}`
                  )
                }
              />
            </TabsContent>

            <TabsContent value="users">
              <UsersSection
                users={users}
                onOpenUser={(id) => startPrivateMutation.mutate(id)}
                onProfile={(id) => navigate(`/profile/${id}`)}
              />
            </TabsContent>

            <TabsContent value="chats">
              <ChatsSection
                conversations={conversations}
                currentUserId={user?._id || ''}
                onOpen={(conv) =>
                  navigate(conv.type === 'group' ? `/group/${conv._id}` : `/chat/${conv._id}`)
                }
              />
            </TabsContent>

            <TabsContent value="messages">
              <MessagesSection
                messages={messages}
                onOpen={(msg) =>
                  navigate(
                    msg.conversationId.type === 'group'
                      ? `/group/${msg.conversationId._id}`
                      : `/chat/${msg.conversationId._id}`
                  )
                }
              />
            </TabsContent>
          </Tabs>
        )}
      </div>
    </SubPageLayout>
  );
};

function UsersSection({
  users,
  onOpenUser,
  onProfile,
}: {
  users: Array<{ _id: string; fullName: string; username: string; profilePicture?: string; isOnline: boolean }>;
  onOpenUser: (id: string) => void;
  onProfile: (id: string) => void;
}) {
  if (users.length === 0) return null;
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        People
      </h3>
      <div className="space-y-1">
        {users.map((u) => (
          <div
            key={u._id}
            className="flex items-center justify-between rounded-xl px-2 py-2 hover:bg-secondary/60"
          >
            <button
              type="button"
              onClick={() => onProfile(u._id)}
              className="flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              <UserAvatar name={u.fullName} src={u.profilePicture} isOnline={u.isOnline} size="sm" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{u.fullName}</p>
                <p className="truncate text-xs text-muted-foreground">@{u.username}</p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => onOpenUser(u._id)}
              className="rounded-full p-2 text-[#3390EC] hover:bg-accent"
              title="Open chat"
            >
              <MessageSquare className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function ChatsSection({
  conversations,
  currentUserId,
  onOpen,
}: {
  conversations: Array<{
    _id: string;
    type: 'private' | 'group' | 'saved';
    groupName?: string;
    groupImage?: string;
    participants: Array<{ _id: string; fullName: string; profilePicture?: string }>;
  }>;
  currentUserId: string;
  onOpen: (c: { _id: string; type: 'private' | 'group' | 'saved' }) => void;
}) {
  if (conversations.length === 0) return null;
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <Users className="h-3.5 w-3.5" /> Conversations & Groups
      </h3>
      <div className="space-y-1">
        {conversations.map((c) => {
          const other = c.participants.find((p) => p._id !== currentUserId);
          const name =
            c.type === 'saved'
              ? 'Saved Messages'
              : c.type === 'group'
                ? c.groupName || 'Group'
                : other?.fullName || 'Chat';
          const img = c.type === 'group' ? c.groupImage : other?.profilePicture;
          return (
            <button
              key={c._id}
              type="button"
              onClick={() => onOpen(c)}
              className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-secondary/60"
            >
              <UserAvatar name={name} src={img} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{name}</p>
                <p className="text-xs capitalize text-muted-foreground">{c.type}</p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function MessagesSection({
  messages,
  onOpen,
}: {
  messages: Array<{
    _id: string;
    content: string;
    createdAt: string;
    senderId: { fullName: string; profilePicture?: string };
    conversationId: { _id: string; type: 'private' | 'group' | 'saved'; groupName?: string };
  }>;
  onOpen: (m: { conversationId: { _id: string; type: 'private' | 'group' | 'saved' } }) => void;
}) {
  if (messages.length === 0) return null;
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Messages
      </h3>
      <div className="space-y-1.5">
        {messages.map((m) => (
          <button
            key={m._id}
            type="button"
            onClick={() => onOpen(m)}
            className="flex w-full items-start gap-3 rounded-xl px-2 py-2 text-left hover:bg-secondary/60"
          >
            <UserAvatar
              name={m.senderId?.fullName || 'User'}
              src={m.senderId?.profilePicture}
              size="sm"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-sm font-medium">
                  {m.senderId?.fullName}
                  {m.conversationId?.groupName ? ` in ${m.conversationId.groupName}` : ''}
                </p>
                <span className="text-[11px] text-muted-foreground">
                  {formatConversationTime(m.createdAt)}
                </span>
              </div>
              <p className="line-clamp-2 text-xs text-muted-foreground">{m.content}</p>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
