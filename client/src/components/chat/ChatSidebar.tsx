import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Bell,
  Bookmark,
  BookUser,
  Check,
  CheckCheck,
  Menu,
  MessageSquarePlus,
  Moon,
  MoreVertical,
  Phone,
  Pin,
  Search,
  Settings,
  Sun,
  Trash2,
  User as UserIcon,
  Users,
  Volume2,
  VolumeX,
  LogOut,
  Compass,
} from 'lucide-react';
import { toast } from 'sonner';
import { conversationApi, notificationApi, userApi } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { useSocket } from '@/context/SocketContext';
import { useTheme } from '@/context/ThemeContext';
import { Conversation, User } from '@/types';
import { cn, formatConversationTime } from '@/utils/format';
import { UserAvatar } from '@/components/UserAvatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface ChatSidebarProps {
  activeConversationId?: string;
  archivedView?: boolean;
}

export const ChatSidebar: React.FC<ChatSidebarProps> = ({
  activeConversationId,
  archivedView = false,
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, logout } = useAuth();
  const { typingMap } = useSocket();
  const { resolvedTheme, toggleTheme } = useTheme();

  const [searchQuery, setSearchQuery] = useState('');
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [userSearch, setUserSearch] = useState('');

  const { data: conversations = [], isLoading } = useQuery({
    queryKey: ['conversations', archivedView],
    queryFn: () => conversationApi.list(archivedView),
  });

  const { data: notifData } = useQuery({
    queryKey: ['notifications'],
    queryFn: notificationApi.list,
  });

  const { data: searchedUsers = [], isFetching: searchingUsers } = useQuery({
    queryKey: ['user-search', userSearch],
    queryFn: () => userApi.searchUsers(userSearch),
    enabled: newChatOpen,
  });

  const startPrivateMutation = useMutation({
    mutationFn: (recipientId: string) => conversationApi.createPrivate(recipientId),
    onSuccess: (conv) => {
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      setNewChatOpen(false);
      navigate(`/chat/${conv._id}`);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const getConversationMeta = (conv: Conversation) => {
    if (conv.type === 'saved') {
      return {
        title: 'Saved Messages',
        image: '',
        isOnline: false,
        isSaved: true,
        otherUser: null as User | null,
      };
    }
    if (conv.type === 'group') {
      return {
        title: conv.groupName || 'Unnamed Group',
        image: conv.groupImage,
        isOnline: false,
        isSaved: false,
        otherUser: null as User | null,
      };
    }
    const other =
      conv.participants.find((p) => p._id !== user?._id) || conv.participants[0] || null;
    return {
      title: other?.fullName || 'Unknown User',
      image: other?.profilePicture,
      isOnline: Boolean(other?.isOnline),
      isSaved: false,
      otherUser: other,
    };
  };

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((conv) => {
      const meta = getConversationMeta(conv);
      return (
        meta.title.toLowerCase().includes(q) ||
        meta.otherUser?.username?.toLowerCase().includes(q) ||
        conv.lastMessage?.content?.toLowerCase().includes(q)
      );
    });
  }, [conversations, searchQuery, user?._id]);

  const handleAction = async (
    e: React.MouseEvent,
    action: () => Promise<unknown>,
    successMsg?: string
  ) => {
    e.stopPropagation();
    try {
      await action();
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      if (successMsg) toast.success(successMsg);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Action failed');
    }
  };

  const renderLastMessagePreview = (conv: Conversation) => {
    const typingUsers = typingMap[conv._id] || [];
    if (typingUsers.length > 0) {
      return (
        <span className="font-medium text-[#3390EC]">
          {conv.type === 'group'
            ? `${typingUsers[0].username} is typing...`
            : 'typing...'}
        </span>
      );
    }

    const msg = conv.lastMessage;
    if (!msg) return <span className="text-muted-foreground">No messages yet</span>;
    if (msg.isDeletedForEveryone) {
      return <span className="italic text-muted-foreground">Message deleted</span>;
    }

    const senderPrefix =
      conv.type === 'group' && msg.senderId
        ? `${msg.senderId._id === user?._id ? 'You' : msg.senderId.fullName.split(' ')[0]}: `
        : msg.senderId?._id === user?._id
          ? 'You: '
          : '';

    const body =
      msg.messageType === 'poll'
        ? `📊 Poll: ${msg.poll?.question || msg.content}`
        : msg.messageType === 'call'
          ? `📞 ${msg.content || 'Call'}`
          : msg.content?.trim() ||
            (msg.messageType === 'image'
              ? '📷 Photo'
              : msg.messageType === 'video'
                ? '🎬 Video'
                : msg.messageType === 'voice'
                  ? '🎤 Voice message'
                  : msg.messageType === 'audio'
                    ? '🎵 Audio'
                    : msg.messageType === 'gif'
                      ? 'GIF'
                      : '📎 Document');

    return (
      <span className="truncate text-muted-foreground">
        {senderPrefix && <span className="font-medium text-foreground/80">{senderPrefix}</span>}
        {body}
      </span>
    );
  };

  const unreadNotifs = notifData?.unreadCount || 0;

  return (
    <aside className="flex h-full w-full flex-col border-r border-border bg-background">
      {/* Top Bar */}
      <div className="flex items-center gap-2 px-3 py-2.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="relative shrink-0" aria-label="Menu">
              <Menu className="h-5 w-5" />
              {unreadNotifs > 0 && (
                <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-[#3390EC] ring-2 ring-background" />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <div className="flex items-center gap-3 px-2.5 py-2">
              <UserAvatar name={user?.fullName || 'U'} src={user?.profilePicture} size="sm" />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{user?.fullName}</p>
                <p className="truncate text-xs text-muted-foreground">@{user?.username}</p>
              </div>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => navigate('/profile')}>
              <UserIcon className="h-4 w-4 text-muted-foreground" />
              My Profile
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={async () => {
                try {
                  const saved = await conversationApi.getSavedMessages();
                  queryClient.invalidateQueries({ queryKey: ['conversations'] });
                  navigate(`/chat/${saved._id}`);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : 'Failed to open Saved Messages');
                }
              }}
            >
              <Bookmark className="h-4 w-4 text-[#3390EC]" />
              Saved Messages
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate('/groups/new')}>
              <Users className="h-4 w-4 text-muted-foreground" />
              New Group
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate('/contacts')}>
              <BookUser className="h-4 w-4 text-muted-foreground" />
              Contacts
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate('/calls')}>
              <Phone className="h-4 w-4 text-muted-foreground" />
              Calls
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate('/archived')}>
              <Archive className="h-4 w-4 text-muted-foreground" />
              Archived Chats
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate('/notifications')}>
              <Bell className="h-4 w-4 text-muted-foreground" />
              <span className="flex-1">Notifications</span>
              {unreadNotifs > 0 && (
                <span className="rounded-full bg-[#3390EC] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  {unreadNotifs}
                </span>
              )}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate('/search')}>
              <Compass className="h-4 w-4 text-muted-foreground" />
              Global Search
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate('/settings')}>
              <Settings className="h-4 w-4 text-muted-foreground" />
              Settings
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={toggleTheme}>
              {resolvedTheme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-muted-foreground" />
              )}
              {resolvedTheme === 'dark' ? 'Light Mode' : 'Dark Mode'}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={async () => {
                await logout();
                navigate('/login');
              }}
              className="text-destructive focus:text-destructive"
            >
              <LogOut className="h-4 w-4" />
              Logout
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={archivedView ? 'Search archived...' : 'Search chats...'}
            className="h-9 rounded-full border-0 bg-secondary pl-9 pr-8 text-sm focus-visible:ring-1"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => navigate(`/search?q=${encodeURIComponent(searchQuery)}`)}
              title="Search globally"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-[#3390EC] hover:underline"
            >
              All
            </button>
          )}
        </div>

        <Button
          variant="ghost"
          size="icon"
          onClick={() => setNewChatOpen(true)}
          title="New Private Chat"
          className="shrink-0 text-[#3390EC]"
        >
          <MessageSquarePlus className="h-5 w-5" />
        </Button>
      </div>

      {archivedView && (
        <div className="flex items-center justify-between border-b border-border bg-secondary/50 px-4 py-2 text-xs font-medium">
          <span className="flex items-center gap-1.5">
            <Archive className="h-3.5 w-3.5 text-[#3390EC]" />
            Archived Chats
          </span>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="text-[#3390EC] hover:underline"
          >
            Back to All Chats
          </button>
        </div>
      )}

      {/* Conversation List */}
      <div className="flex-1 overflow-y-auto px-2 py-1">
        {isLoading ? (
          <div className="space-y-2 p-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex items-center gap-3 rounded-xl p-2">
                <div className="h-11 w-11 animate-pulse rounded-full bg-muted" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-2/3 animate-pulse rounded bg-muted" />
                  <div className="h-3 w-4/5 animate-pulse rounded bg-muted" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredConversations.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-16 text-center">
            <MessageSquarePlus className="mb-3 h-10 w-10 text-muted-foreground/50" />
            <p className="text-sm font-medium">
              {archivedView ? 'No archived chats' : 'No conversations yet'}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {archivedView
                ? 'Chats you archive will appear here.'
                : 'Start a new chat or create a group to begin messaging.'}
            </p>
            {!archivedView && (
              <Button size="sm" className="mt-4" onClick={() => setNewChatOpen(true)}>
                Start Messaging
              </Button>
            )}
          </div>
        ) : (
          filteredConversations.map((conv) => {
            const meta = getConversationMeta(conv);
            const isActive = conv._id === activeConversationId;
            const isPinned = conv.pinnedBy?.includes(user?._id || '');
            const isMuted = conv.mutedBy?.includes(user?._id || '');
            const isArchived = conv.archivedBy?.includes(user?._id || '');
            const unread = conv.unreadCounts?.[user?._id || ''] || 0;
            const isOwnLast = conv.lastMessage?.senderId?._id === user?._id;
            const targetRoute =
              conv.type === 'group' ? `/group/${conv._id}` : `/chat/${conv._id}`;

            return (
              <div
                key={conv._id}
                onClick={() => navigate(targetRoute)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') navigate(targetRoute);
                }}
                className={cn(
                  'group relative flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2.5 transition-colors',
                  isActive
                    ? 'bg-[#3390EC] text-white'
                    : 'hover:bg-secondary/80 dark:hover:bg-accent/50'
                )}
              >
                {meta.isSaved ? (
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#3390EC] text-white">
                    <Bookmark className="h-5 w-5" />
                  </div>
                ) : (
                  <UserAvatar
                    name={meta.title}
                    src={meta.image}
                    isOnline={meta.isOnline}
                    size="md"
                  />
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-sm font-semibold">{meta.title}</span>
                      {isMuted && (
                        <VolumeX
                          className={cn(
                            'h-3.5 w-3.5 shrink-0',
                            isActive ? 'text-white/80' : 'text-muted-foreground'
                          )}
                        />
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {isOwnLast && conv.lastMessage && !conv.lastMessage.isDeletedForEveryone && (
                        <span className={isActive ? 'text-white/90' : 'text-[#3390EC]'}>
                          {conv.lastMessage.status === 'read' ? (
                            <CheckCheck className="h-3.5 w-3.5" />
                          ) : conv.lastMessage.status === 'delivered' ? (
                            <CheckCheck className="h-3.5 w-3.5 opacity-70" />
                          ) : (
                            <Check className="h-3.5 w-3.5 opacity-70" />
                          )}
                        </span>
                      )}
                      <span
                        className={cn(
                          'text-[11px]',
                          isActive ? 'text-white/85' : 'text-muted-foreground'
                        )}
                      >
                        {formatConversationTime(conv.lastMessageAt || conv.updatedAt)}
                      </span>
                    </div>
                  </div>

                  <div className="mt-0.5 flex items-center justify-between gap-2">
                    <div
                      className={cn(
                        'min-w-0 flex-1 truncate text-xs',
                        isActive ? '[&_*]:!text-white/90' : ''
                      )}
                    >
                      {renderLastMessagePreview(conv)}
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {isPinned && (
                        <Pin
                          className={cn(
                            'h-3.5 w-3.5 rotate-45',
                            isActive ? 'text-white/85' : 'text-muted-foreground'
                          )}
                        />
                      )}
                      {unread > 0 && (
                        <span
                          className={cn(
                            'inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[11px] font-semibold',
                            isActive
                              ? 'bg-white text-[#3390EC]'
                              : isMuted
                                ? 'bg-muted-foreground/30 text-foreground'
                                : 'bg-[#3390EC] text-white'
                          )}
                        >
                          {unread}
                        </span>
                      )}

                      <DropdownMenu>
                        <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className={cn(
                              'rounded-full p-1 opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100',
                              isActive ? 'hover:bg-white/20' : 'hover:bg-accent'
                            )}
                            aria-label="Conversation options"
                          >
                            <MoreVertical className="h-3.5 w-3.5" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                          <DropdownMenuItem
                            onClick={(e) =>
                              handleAction(
                                e,
                                () => conversationApi.togglePin(conv._id),
                                isPinned ? 'Unpinned' : 'Pinned'
                              )
                            }
                          >
                            <Pin className="h-4 w-4" />
                            {isPinned ? 'Unpin Chat' : 'Pin Chat'}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={(e) =>
                              handleAction(
                                e,
                                () => conversationApi.toggleMute(conv._id),
                                isMuted ? 'Unmuted' : 'Muted'
                              )
                            }
                          >
                            {isMuted ? (
                              <Volume2 className="h-4 w-4" />
                            ) : (
                              <VolumeX className="h-4 w-4" />
                            )}
                            {isMuted ? 'Unmute' : 'Mute Notifications'}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={(e) =>
                              handleAction(
                                e,
                                () => conversationApi.toggleArchive(conv._id),
                                isArchived ? 'Unarchived' : 'Archived'
                              )
                            }
                          >
                            <Archive className="h-4 w-4" />
                            {isArchived ? 'Unarchive' : 'Archive'}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onClick={(e) =>
                              handleAction(
                                e,
                                async () => {
                                  await conversationApi.deleteConversation(conv._id);
                                  if (isActive) navigate('/');
                                },
                                'Conversation deleted'
                              )
                            }
                          >
                            <Trash2 className="h-4 w-4" />
                            {conv.type === 'group' ? 'Delete Group' : 'Delete Chat'}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* New Private Chat Dialog */}
      <Dialog open={newChatOpen} onOpenChange={setNewChatOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>New Message</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Input
              placeholder="Search people by name or @username..."
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              autoFocus
            />
            <div className="max-h-72 space-y-1 overflow-y-auto">
              {searchingUsers ? (
                <p className="py-6 text-center text-sm text-muted-foreground">Searching...</p>
              ) : searchedUsers.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  No users found.
                </p>
              ) : (
                searchedUsers.map((u) => (
                  <button
                    key={u._id}
                    type="button"
                    onClick={() => startPrivateMutation.mutate(u._id)}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors hover:bg-accent"
                  >
                    <UserAvatar
                      name={u.fullName}
                      src={u.profilePicture}
                      isOnline={u.isOnline}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{u.fullName}</p>
                      <p className="truncate text-xs text-muted-foreground">@{u.username}</p>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </aside>
  );
};
