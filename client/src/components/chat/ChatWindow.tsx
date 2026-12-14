import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeft,
  BarChart2,
  Bookmark,
  Check,
  CheckCheck,
  Copy,
  Download,
  Edit3,
  FileText,
  Forward,
  Info,
  Loader2,
  MoreHorizontal,
  Paperclip,
  Phone,
  PhoneMissed,
  Pin,
  PinOff,
  Plus,
  Reply,
  Search,
  Send,
  Smile,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { conversationApi, messageApi } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { useSocket } from '@/context/SocketContext';
import { useCall } from '@/context/CallContext';
import { Attachment, Conversation, Message } from '@/types';
import {
  cn,
  formatDateSeparator,
  formatFileSize,
  formatLastSeen,
  formatMessageTime,
  isDifferentDay,
  resolveMediaUrl,
} from '@/utils/format';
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
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmojiGifPicker } from './EmojiGifPicker';
import { VoiceRecorder } from './VoiceRecorder';

const QUICK_REACTIONS = ['👍', '❤️', '🔥', '😂', '😮', '🎉'];

interface ChatWindowProps {
  conversation: Conversation;
  onToggleDetails: () => void;
  detailsOpen: boolean;
}

export const ChatWindow: React.FC<ChatWindowProps> = ({
  conversation,
  onToggleDetails,
  detailsOpen,
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { typingMap, emitTypingStart, emitTypingStop, markReadSocket, joinConversation } =
    useSocket();
  const { startCall } = useCall();

  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingMsg, setEditingMsg] = useState<Message | null>(null);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name: string } | null>(null);
  const [forwardMsg, setForwardMsg] = useState<Message | null>(null);
  const [forwardTargets, setForwardTargets] = useState<string[]>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [pollMultiple, setPollMultiple] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showScrollDown, setShowScrollDown] = useState(false);

  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  const isGroup = conversation.type === 'group';
  const isSaved = conversation.type === 'saved';
  const otherUser =
    !isGroup && !isSaved
      ? conversation.participants.find((p) => p._id !== user?._id) || conversation.participants[0]
      : undefined;

  const { data: messagePage, isLoading: loadingMessages } = useQuery({
    queryKey: ['messages', conversation._id, searchTerm],
    queryFn: () =>
      messageApi.list(conversation._id, {
        search: searchTerm.trim() || undefined,
        limit: 40,
      }),
  });

  const { data: allConversations = [] } = useQuery({
    queryKey: ['conversations', false],
    queryFn: () => conversationApi.list(false),
    enabled: Boolean(forwardMsg),
  });

  const messages = messagePage?.messages || [];

  useEffect(() => {
    joinConversation(conversation._id);
    markReadSocket(conversation._id);
    messageApi.markRead(conversation._id).catch(() => undefined);
    queryClient.invalidateQueries({ queryKey: ['conversations'] });
  }, [conversation._id]);

  useEffect(() => {
    if (messages.length > 0 && !searchTerm) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      const last = messages[messages.length - 1];
      if (last && last.senderId?._id !== user?._id && !last.readBy?.includes(user?._id || '')) {
        markReadSocket(conversation._id);
      }
    }
  }, [messages.length, conversation._id]);

  const handleLoadOlder = async () => {
    if (!messagePage?.nextCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const older = await messageApi.list(conversation._id, {
        before: messagePage.nextCursor,
        limit: 40,
      });
      queryClient.setQueryData<{
        messages: Message[];
        hasMore: boolean;
        nextCursor: string | null;
      }>(['messages', conversation._id, ''], (prev) => {
        if (!prev) return older;
        const existingIds = new Set(prev.messages.map((m) => m._id));
        const uniqueOlder = older.messages.filter((m) => !existingIds.has(m._id));
        return {
          messages: [...uniqueOlder, ...prev.messages],
          hasMore: older.hasMore,
          nextCursor: older.nextCursor,
        };
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to load older messages');
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleTypingChange = (val: string) => {
    setText(val);
    if (val.trim()) {
      emitTypingStart(conversation._id);
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = window.setTimeout(() => {
        emitTypingStop(conversation._id);
      }, 2000);
    } else {
      emitTypingStop(conversation._id);
    }
  };

  const appendMessageToCache = (newMsg: Message) => {
    queryClient.setQueriesData<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(
      { queryKey: ['messages', conversation._id] },
      (prev) => {
        if (!prev) return prev;
        if (prev.messages.some((m) => m._id === newMsg._id)) return prev;
        return { ...prev, messages: [...prev.messages, newMsg] };
      }
    );
    queryClient.invalidateQueries({ queryKey: ['conversations'] });
  };

  const handleReactMessage = async (messageId: string, emoji: string) => {
    try {
      const reactions = await messageApi.react(messageId, emoji);
      queryClient.setQueriesData<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(
        { queryKey: ['messages', conversation._id] },
        (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            messages: prev.messages.map((m) =>
              m._id === messageId ? { ...m, reactions } : m
            ),
          };
        }
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to react');
    }
  };

  const handleDeleteMessage = async (messageId: string, scope: 'me' | 'everyone') => {
    try {
      await messageApi.remove(messageId, scope);
      queryClient.setQueriesData<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(
        { queryKey: ['messages', conversation._id] },
        (prev) => {
          if (!prev) return prev;
          if (scope === 'me') {
            return { ...prev, messages: prev.messages.filter((m) => m._id !== messageId) };
          }
          return {
            ...prev,
            messages: prev.messages.map((m) =>
              m._id === messageId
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
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to delete message');
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (sending) return;

    if (editingMsg) {
      const trimmed = text.trim();
      if (!trimmed) return;
      setSending(true);
      try {
        const updated = await messageApi.edit(editingMsg._id, trimmed);
        queryClient.setQueriesData<{
          messages: Message[];
          hasMore: boolean;
          nextCursor: string | null;
        }>({ queryKey: ['messages', conversation._id] }, (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            messages: prev.messages.map((m) => (m._id === updated._id ? updated : m)),
          };
        });
        setEditingMsg(null);
        setText('');
        emitTypingStop(conversation._id);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Failed to edit message');
      } finally {
        setSending(false);
      }
      return;
    }

    if (!text.trim() && pendingFiles.length === 0) return;

    setSending(true);
    try {
      let attachments: Attachment[] = [];
      let messageType: Message['messageType'] = 'text';

      if (pendingFiles.length > 0) {
        const uploaded = await messageApi.uploadFiles(pendingFiles);
        attachments = uploaded.attachments;
        messageType = uploaded.suggestedMessageType;
      }

      const sent = await messageApi.send({
        conversationId: conversation._id,
        messageType,
        content: text.trim(),
        replyTo: replyTo?._id || null,
        attachments,
      });

      appendMessageToCache(sent);
      setText('');
      setPendingFiles([]);
      setReplyTo(null);
      setPickerOpen(false);
      emitTypingStop(conversation._id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to send message');
    } finally {
      setSending(false);
    }
  };

  const handleSendGif = async (gifUrl: string, title: string) => {
    setSending(true);
    try {
      const sent = await messageApi.send({
        conversationId: conversation._id,
        messageType: 'gif',
        content: '',
        replyTo: replyTo?._id || null,
        attachments: [
          {
            url: gifUrl,
            filename: `${title}.svg`,
            originalName: title,
            mimeType: 'image/gif',
            size: 1024,
            storageProvider: 'local',
          },
        ],
      });
      appendMessageToCache(sent);
      setPickerOpen(false);
      setReplyTo(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to send GIF');
    } finally {
      setSending(false);
    }
  };

  const handleSendVoice = async (file: File, durationSec: number) => {
    setSending(true);
    try {
      const uploaded = await messageApi.uploadFiles([file], 'voice', durationSec);
      const sent = await messageApi.send({
        conversationId: conversation._id,
        messageType: 'voice',
        content: '',
        replyTo: replyTo?._id || null,
        attachments: uploaded.attachments,
      });
      appendMessageToCache(sent);
      setReplyTo(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to send voice message');
    } finally {
      setSending(false);
    }
  };

  const handleForwardSubmit = async () => {
    if (!forwardMsg || forwardTargets.length === 0) return;
    try {
      await messageApi.forward(forwardMsg._id, forwardTargets);
      toast.success(
        `Forwarded to ${forwardTargets.length} chat${forwardTargets.length > 1 ? 's' : ''}`
      );
      setForwardMsg(null);
      setForwardTargets([]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Forward failed');
    }
  };

  const handlePinMessage = async (messageId: string | null) => {
    try {
      await conversationApi.pinMessage(conversation._id, messageId);
      queryClient.invalidateQueries({ queryKey: ['conversation', conversation._id] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      toast.success(messageId ? 'Message pinned' : 'Message unpinned');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to update pin');
    }
  };

  const handleVotePoll = async (msg: Message, optionIndex: number) => {
    if (!msg.poll || !user) return;
    const currentSelected = msg.poll.options
      .map((opt, idx) => (opt.votes.includes(user._id) ? idx : -1))
      .filter((idx) => idx !== -1);

    let nextIndexes: number[];
    if (msg.poll.allowsMultipleAnswers) {
      nextIndexes = currentSelected.includes(optionIndex)
        ? currentSelected.filter((i) => i !== optionIndex)
        : [...currentSelected, optionIndex];
    } else {
      nextIndexes = currentSelected.includes(optionIndex) ? [] : [optionIndex];
    }

    try {
      const updated = await messageApi.votePoll(msg._id, nextIndexes);
      queryClient.setQueriesData<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(
        { queryKey: ['messages', conversation._id] },
        (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            messages: prev.messages.map((m) => (m._id === updated._id ? updated : m)),
          };
        }
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to vote');
    }
  };

  const handleCreatePoll = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = pollQuestion.trim();
    const opts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!q || opts.length < 2) {
      toast.error('Enter a question and at least 2 options');
      return;
    }
    setSending(true);
    try {
      const sent = await messageApi.send({
        conversationId: conversation._id,
        messageType: 'poll',
        poll: { question: q, options: opts, allowsMultipleAnswers: pollMultiple },
      });
      appendMessageToCache(sent);
      setPollOpen(false);
      setPollQuestion('');
      setPollOptions(['', '']);
      setPollMultiple(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to create poll');
    } finally {
      setSending(false);
    }
  };

  const handleMessagesScroll = () => {
    const el = messagesContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollDown(distanceFromBottom > 240);
  };

  const handleDropFiles = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length > 0) {
      setPendingFiles((prev) => [...prev, ...files]);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = Array.from(e.clipboardData?.items || []);
    const pastedFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) pastedFiles.push(file);
      }
    }
    if (pastedFiles.length > 0) {
      setPendingFiles((prev) => [...prev, ...pastedFiles]);
    }
  };

  const typingList = typingMap[conversation._id] || [];
  const subtitle = useMemo(() => {
    if (isSaved) return 'Your personal cloud';
    if (typingList.length > 0) {
      return isGroup
        ? `${typingList.map((t) => t.username).join(', ')} typing...`
        : 'typing...';
    }
    if (isGroup) {
      const onlineCount = conversation.participants.filter((p) => p.isOnline).length;
      return `${conversation.participants.length} members${onlineCount > 0 ? `, ${onlineCount} online` : ''}`;
    }
    return formatLastSeen(otherUser?.lastSeen, otherUser?.isOnline);
  }, [isSaved, typingList, isGroup, conversation.participants, otherUser]);

  const title = isSaved
    ? 'Saved Messages'
    : isGroup
      ? conversation.groupName || 'Group Chat'
      : otherUser?.fullName || 'Private Chat';

  const avatarSrc = isGroup ? conversation.groupImage : otherUser?.profilePicture;

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden bg-background"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={handleDropFiles}
    >
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center border-2 border-dashed border-[#3390EC] bg-[#3390EC]/10 backdrop-blur-xs">
          <div className="rounded-2xl bg-card px-6 py-4 text-center shadow-lg">
            <Paperclip className="mx-auto mb-2 h-7 w-7 text-[#3390EC]" />
            <p className="text-sm font-semibold">Drop files to attach</p>
          </div>
        </div>
      )}

      {/* Chat Header */}
      <header className="flex shrink-0 items-center gap-2 border-b border-border bg-background px-3 py-2.5 sm:px-4">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => navigate('/')}
          className="md:hidden"
          aria-label="Back to chats"
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>

        <button
          type="button"
          onClick={onToggleDetails}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          {isSaved ? (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#3390EC] text-white">
              <Bookmark className="h-4 w-4" />
            </div>
          ) : (
            <UserAvatar
              name={title}
              src={avatarSrc}
              isOnline={!isGroup && otherUser?.isOnline}
              size="sm"
            />
          )}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold sm:text-base">{title}</h2>
            <p
              className={cn(
                'truncate text-xs',
                typingList.length > 0 || (!isGroup && !isSaved && otherUser?.isOnline)
                  ? 'font-medium text-[#3390EC]'
                  : 'text-muted-foreground'
              )}
            >
              {subtitle}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1">
          {!isGroup && !isSaved && otherUser && (
            <>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => void startCall(otherUser, conversation._id, 'voice')}
                title="Voice call"
              >
                <Phone className="h-5 w-5 text-muted-foreground hover:text-[#3390EC]" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => void startCall(otherUser, conversation._id, 'video')}
                title="Video call"
              >
                <Video className="h-5 w-5 text-muted-foreground hover:text-[#3390EC]" />
              </Button>
            </>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => {
              setSearchOpen((p) => !p);
              if (searchOpen) setSearchTerm('');
            }}
            title="Search messages"
          >
            <Search className="h-5 w-5 text-muted-foreground" />
          </Button>
          <Button
            variant={detailsOpen ? 'secondary' : 'ghost'}
            size="icon"
            onClick={onToggleDetails}
            title="Conversation details"
          >
            <Info className="h-5 w-5 text-muted-foreground" />
          </Button>
        </div>
      </header>

      {/* Pinned Message Banner */}
      {conversation.pinnedMessage && !conversation.pinnedMessage.isDeletedForEveryone && (
        <div className="flex items-center gap-3 border-b border-border bg-secondary/40 px-4 py-1.5">
          <div className="h-7 w-0.5 rounded-full bg-[#3390EC]" />
          <button
            type="button"
            onClick={() => {
              const target = document.getElementById(`msg-${conversation.pinnedMessage?._id}`);
              target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }}
            className="min-w-0 flex-1 text-left"
          >
            <p className="flex items-center gap-1 text-[11px] font-semibold text-[#3390EC]">
              <Pin className="h-3 w-3" /> Pinned Message
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {conversation.pinnedMessage.content || `[${conversation.pinnedMessage.messageType}]`}
            </p>
          </button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6 text-muted-foreground"
            title="Unpin message"
            onClick={() => void handlePinMessage(null)}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}

      {/* In-Chat Search Bar */}
      {searchOpen && (
        <div className="flex items-center gap-2 border-b border-border bg-secondary/50 px-4 py-2">
          <Search className="h-4 w-4 text-muted-foreground" />
          <Input
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search messages in this chat..."
            className="h-8 border-0 bg-background text-sm"
            autoFocus
          />
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => {
              setSearchTerm('');
              setSearchOpen(false);
            }}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Message List */}
      <div
        ref={messagesContainerRef}
        onScroll={handleMessagesScroll}
        className="telegram-chat-bg relative flex-1 overflow-y-auto px-3 py-4 sm:px-6"
      >
        {messagePage?.hasMore && !searchTerm && (
          <div className="mb-4 flex justify-center">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleLoadOlder}
              disabled={loadingOlder}
              className="rounded-full text-xs shadow-sm"
            >
              {loadingOlder ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Load earlier messages'}
            </Button>
          </div>
        )}

        {loadingMessages ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-7 w-7 animate-spin text-[#3390EC]" />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="rounded-2xl bg-card/90 px-5 py-4 shadow-sm backdrop-blur-sm">
              <p className="text-sm font-medium">
                {searchTerm ? 'No matching messages found' : 'No messages here yet...'}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {searchTerm
                  ? 'Try another search keyword.'
                  : 'Send a message, photo, or voice note to start the conversation!'}
              </p>
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-1.5">
            {messages.map((msg, idx) => {
              const prev = idx > 0 ? messages[idx - 1] : null;
              const showDate = !prev || isDifferentDay(prev.createdAt, msg.createdAt);
              const isOwn = msg.senderId?._id === user?._id;
              const showSenderName =
                isGroup && !isOwn && (!prev || prev.senderId?._id !== msg.senderId?._id || showDate);

              return (
                <React.Fragment key={msg._id}>
                  {showDate && (
                    <div className="my-3 flex justify-center">
                      <span className="rounded-full bg-black/25 px-3 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm dark:bg-white/10">
                        {formatDateSeparator(msg.createdAt)}
                      </span>
                    </div>
                  )}

                  <div
                    id={`msg-${msg._id}`}
                    className={cn(
                      'group flex items-end gap-2',
                      isOwn ? 'justify-end' : 'justify-start'
                    )}
                  >
                    {isGroup && !isOwn && (
                      <div className="w-7 shrink-0">
                        {showSenderName && (
                          <UserAvatar
                            name={msg.senderId?.fullName || 'U'}
                            src={msg.senderId?.profilePicture}
                            size="xs"
                          />
                        )}
                      </div>
                    )}

                    {/* Quick actions on left for outgoing */}
                    {isOwn && !msg.isDeletedForEveryone && (
                      <div className="flex items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100 sm:opacity-0">
                        <MessageActionsMenu
                          msg={msg}
                          isOwn={isOwn}
                          onReply={() => setReplyTo(msg)}
                          onEdit={() => {
                            setEditingMsg(msg);
                            setText(msg.content);
                          }}
                          onForward={() => setForwardMsg(msg)}
                          onCopy={() => {
                            navigator.clipboard.writeText(msg.content || '');
                            toast.success('Copied to clipboard');
                          }}
                          onDelete={(scope) => handleDeleteMessage(msg._id, scope)}
                          onReact={(emoji) => handleReactMessage(msg._id, emoji)}
                          isPinned={conversation.pinnedMessage?._id === msg._id}
                          onTogglePin={() =>
                            void handlePinMessage(
                              conversation.pinnedMessage?._id === msg._id ? null : msg._id
                            )
                          }
                        />
                      </div>
                    )}

                    <div
                      className={cn(
                        'relative max-w-[85%] rounded-2xl px-3.5 py-2 shadow-sm sm:max-w-[72%]',
                        isOwn
                          ? 'rounded-br-sm bg-[#EEFFDE] text-slate-900 dark:bg-[#2B5278] dark:text-white'
                          : 'rounded-bl-sm bg-white text-slate-900 dark:bg-[#182533] dark:text-slate-100'
                      )}
                    >
                      {showSenderName && (
                        <button
                          type="button"
                          onClick={() => navigate(`/profile/${msg.senderId?._id}`)}
                          className="mb-0.5 block text-xs font-semibold text-[#3390EC] hover:underline"
                        >
                          {msg.senderId?.fullName}
                        </button>
                      )}

                      {msg.forwardedFrom?.senderName && !msg.isDeletedForEveryone && (
                        <p className="mb-1 flex items-center gap-1 text-[11px] italic text-[#3390EC] dark:text-sky-300">
                          <Forward className="h-3 w-3" />
                          Forwarded from {msg.forwardedFrom.senderName}
                        </p>
                      )}

                      {msg.replyTo && !msg.isDeletedForEveryone && (
                        <div className="mb-1.5 rounded-lg border-l-2 border-[#3390EC] bg-black/5 px-2.5 py-1 text-xs dark:bg-white/10">
                          <p className="font-semibold text-[#3390EC] dark:text-sky-300">
                            {msg.replyTo.senderId?.fullName || 'User'}
                          </p>
                          <p className="truncate opacity-80">
                            {msg.replyTo.isDeletedForEveryone
                              ? 'Deleted message'
                              : msg.replyTo.content || `[${msg.replyTo.messageType}]`}
                          </p>
                        </div>
                      )}

                      {msg.isDeletedForEveryone ? (
                        <p className="text-sm italic opacity-70">This message was deleted</p>
                      ) : msg.messageType === 'call' ? (
                        <div className="flex items-center gap-3 py-0.5">
                          <div
                            className={cn(
                              'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white',
                              msg.callInfo?.status === 'missed' || msg.callInfo?.status === 'declined'
                                ? 'bg-rose-500'
                                : 'bg-[#3390EC]'
                            )}
                          >
                            {msg.callInfo?.status === 'missed' ? (
                              <PhoneMissed className="h-4 w-4" />
                            ) : msg.callInfo?.callType === 'video' ? (
                              <Video className="h-4 w-4" />
                            ) : (
                              <Phone className="h-4 w-4" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium">{msg.content}</p>
                            {!isGroup && !isSaved && otherUser && (
                              <button
                                type="button"
                                onClick={() =>
                                  void startCall(
                                    otherUser,
                                    conversation._id,
                                    msg.callInfo?.callType || 'voice'
                                  )
                                }
                                className="text-xs font-medium text-[#3390EC] hover:underline dark:text-sky-300"
                              >
                                Call back
                              </button>
                            )}
                          </div>
                        </div>
                      ) : msg.messageType === 'poll' && msg.poll ? (
                        <div className="min-w-[230px] space-y-2.5 py-0.5 sm:min-w-[270px]">
                          <div>
                            <p className="text-sm font-semibold leading-snug">{msg.poll.question}</p>
                            <p className="text-[11px] opacity-70">
                              {msg.poll.allowsMultipleAnswers ? 'Multiple choice poll' : 'Poll'}
                            </p>
                          </div>
                          {(() => {
                            const totalVotes = msg.poll.options.reduce(
                              (sum, o) => sum + o.votes.length,
                              0
                            );
                            const userVotedAny = msg.poll.options.some((o) =>
                              o.votes.includes(user?._id || '')
                            );
                            return (
                              <>
                                <div className="space-y-1.5">
                                  {msg.poll.options.map((opt, oIdx) => {
                                    const voted = opt.votes.includes(user?._id || '');
                                    const pct =
                                      totalVotes > 0
                                        ? Math.round((opt.votes.length / totalVotes) * 100)
                                        : 0;
                                    return (
                                      <button
                                        key={oIdx}
                                        type="button"
                                        onClick={() => void handleVotePoll(msg, oIdx)}
                                        className={cn(
                                          'relative w-full overflow-hidden rounded-xl border px-3 py-2 text-left text-xs transition-colors',
                                          voted
                                            ? 'border-[#3390EC] bg-[#3390EC]/10'
                                            : 'border-black/10 hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10'
                                        )}
                                      >
                                        {userVotedAny && (
                                          <span
                                            className="absolute inset-y-0 left-0 bg-[#3390EC]/20 transition-all duration-300"
                                            style={{ width: `${pct}%` }}
                                          />
                                        )}
                                        <span className="relative flex items-center justify-between gap-2">
                                          <span className="flex items-center gap-1.5 font-medium">
                                            {voted && <Check className="h-3.5 w-3.5 text-[#3390EC]" />}
                                            {opt.text}
                                          </span>
                                          {userVotedAny && (
                                            <span className="text-[11px] font-semibold opacity-80">
                                              {pct}%
                                            </span>
                                          )}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                                <p className="text-[11px] opacity-70">
                                  {totalVotes} {totalVotes === 1 ? 'vote' : 'votes'}
                                </p>
                              </>
                            );
                          })()}
                        </div>
                      ) : (
                        <>
                          {/* Attachments */}
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="mb-1.5 space-y-2">
                              {msg.attachments.map((att, aIdx) => {
                                const url = resolveMediaUrl(att.url);
                                if (att.mimeType.startsWith('image/') || msg.messageType === 'gif') {
                                  return (
                                    <div key={aIdx} className="group/img relative overflow-hidden rounded-xl">
                                      <img
                                        src={url}
                                        alt={att.originalName}
                                        onClick={() =>
                                          setLightboxImage({ url, name: att.originalName })
                                        }
                                        className="max-h-72 w-full cursor-pointer rounded-xl object-cover"
                                        loading="lazy"
                                      />
                                      <a
                                        href={url}
                                        download={att.originalName}
                                        onClick={(e) => e.stopPropagation()}
                                        className="absolute bottom-2 right-2 rounded-full bg-black/60 p-1.5 text-white opacity-0 transition-opacity group-hover/img:opacity-100"
                                        title="Download"
                                      >
                                        <Download className="h-3.5 w-3.5" />
                                      </a>
                                    </div>
                                  );
                                }
                                if (att.mimeType.startsWith('video/')) {
                                  return (
                                    <video
                                      key={aIdx}
                                      src={url}
                                      controls
                                      className="max-h-72 w-full rounded-xl bg-black"
                                    />
                                  );
                                }
                                if (
                                  att.mimeType.startsWith('audio/') ||
                                  msg.messageType === 'voice'
                                ) {
                                  return (
                                    <div key={aIdx} className="flex flex-col gap-1">
                                      <audio src={url} controls className="h-9 max-w-[250px]" />
                                      <span className="text-[11px] opacity-75">
                                        {msg.messageType === 'voice' ? 'Voice message' : att.originalName}{' '}
                                        {att.duration ? `(${att.duration}s)` : ''}
                                      </span>
                                    </div>
                                  );
                                }
                                return (
                                  <a
                                    key={aIdx}
                                    href={url}
                                    download={att.originalName}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="flex items-center gap-3 rounded-xl bg-black/5 p-2.5 transition-colors hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15"
                                  >
                                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#3390EC] text-white">
                                      <FileText className="h-5 w-5" />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-xs font-semibold">
                                        {att.originalName}
                                      </p>
                                      <p className="text-[11px] opacity-70">
                                        {formatFileSize(att.size)}
                                      </p>
                                    </div>
                                    <Download className="h-4 w-4 shrink-0 opacity-75" />
                                  </a>
                                );
                              })}
                            </div>
                          )}

                          {msg.content && (
                            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                              {msg.content}
                            </p>
                          )}
                        </>
                      )}

                      {/* Reactions row */}
                      {msg.reactions && msg.reactions.length > 0 && !msg.isDeletedForEveryone && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {msg.reactions.map((r) => {
                            const reacted = r.userIds.includes(user?._id || '');
                            return (
                              <button
                                key={r.emoji}
                                type="button"
                                onClick={() => handleReactMessage(msg._id, r.emoji)}
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs transition-colors',
                                  reacted
                                    ? 'bg-[#3390EC] text-white'
                                    : 'bg-black/5 hover:bg-black/10 dark:bg-white/15'
                                )}
                              >
                                <span>{r.emoji}</span>
                                <span className="text-[10px] font-semibold">
                                  {r.userIds.length}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Footer: time, edited, status ticks */}
                      <div className="mt-1 flex items-center justify-end gap-1 text-[10px] opacity-70">
                        {msg.editedAt && <span>edited</span>}
                        <span>{formatMessageTime(msg.createdAt)}</span>
                        {isOwn && !msg.isDeletedForEveryone && (
                          <span
                            className={cn(
                              msg.status === 'read'
                                ? 'text-[#3390EC] opacity-100 dark:text-sky-300'
                                : ''
                            )}
                            title={msg.status}
                          >
                            {msg.status === 'sent' ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <CheckCheck className="h-3.5 w-3.5" />
                            )}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Quick actions on right for incoming */}
                    {!isOwn && !msg.isDeletedForEveryone && (
                      <div className="flex items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100 sm:opacity-0">
                        <MessageActionsMenu
                          msg={msg}
                          isOwn={isOwn}
                          onReply={() => setReplyTo(msg)}
                          onEdit={() => undefined}
                          onForward={() => setForwardMsg(msg)}
                          onCopy={() => {
                            navigator.clipboard.writeText(msg.content || '');
                            toast.success('Copied to clipboard');
                          }}
                          onDelete={(scope) => handleDeleteMessage(msg._id, scope)}
                          onReact={(emoji) => handleReactMessage(msg._id, emoji)}
                          isPinned={conversation.pinnedMessage?._id === msg._id}
                          onTogglePin={() =>
                            void handlePinMessage(
                              conversation.pinnedMessage?._id === msg._id ? null : msg._id
                            )
                          }
                        />
                      </div>
                    )}
                  </div>
                </React.Fragment>
              );
            })}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Scroll-to-Bottom Button */}
      {showScrollDown && (
        <Button
          type="button"
          size="icon"
          variant="secondary"
          onClick={() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })}
          className="absolute bottom-20 right-5 z-30 h-10 w-10 rounded-full border border-border shadow-lg"
          title="Scroll to bottom"
        >
          <ArrowDown className="h-4 w-4" />
        </Button>
      )}

      {/* Reply / Edit Banner */}
      {(replyTo || editingMsg) && (
        <div className="flex items-center gap-3 border-t border-border bg-secondary/70 px-4 py-2">
          <div className="h-8 w-1 rounded-full bg-[#3390EC]" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[#3390EC]">
              {editingMsg
                ? 'Editing message'
                : `Reply to ${replyTo?.senderId?.fullName || 'User'}`}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {editingMsg ? editingMsg.content : replyTo?.content || `[${replyTo?.messageType}]`}
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => {
              setReplyTo(null);
              setEditingMsg(null);
              if (editingMsg) setText('');
            }}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Pending Attachments Preview */}
      {pendingFiles.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t border-border bg-secondary/40 px-4 py-2">
          {pendingFiles.map((file, idx) => (
            <div
              key={`${file.name}-${idx}`}
              className="flex items-center gap-2 rounded-xl border border-border bg-card px-2.5 py-1 text-xs"
            >
              <span className="max-w-[140px] truncate font-medium">{file.name}</span>
              <span className="text-muted-foreground">{formatFileSize(file.size)}</span>
              <button
                type="button"
                onClick={() => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                className="text-muted-foreground hover:text-destructive"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={handleSend}
        className="relative flex shrink-0 items-end gap-1.5 border-t border-border bg-background px-2.5 py-2.5 sm:px-4"
      >
        {pickerOpen && (
          <div className="absolute bottom-16 left-2 z-40 sm:left-4">
            <EmojiGifPicker
              onSelectEmoji={(emoji) => setText((prev) => prev + emoji)}
              onSelectGif={handleSendGif}
            />
          </div>
        )}

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => setPickerOpen((prev) => !prev)}
          className={cn(pickerOpen ? 'text-[#3390EC]' : 'text-muted-foreground')}
          title="Emoji & GIFs"
        >
          <Smile className="h-5 w-5" />
        </Button>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            const list = Array.from(e.target.files || []);
            if (list.length > 0) setPendingFiles((prev) => [...prev, ...list]);
            e.target.value = '';
          }}
        />

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => fileInputRef.current?.click()}
          className="text-muted-foreground"
          title="Attach files"
        >
          <Paperclip className="h-5 w-5" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => setPollOpen(true)}
          className="text-muted-foreground"
          title="Create poll"
        >
          <BarChart2 className="h-5 w-5" />
        </Button>

        <textarea
          rows={1}
          value={text}
          onChange={(e) => handleTypingChange(e.target.value)}
          onPaste={handlePaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          placeholder="Message"
          className="max-h-32 min-h-[40px] flex-1 resize-none rounded-2xl border border-input bg-secondary/50 px-4 py-2.5 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-[#3390EC]"
        />

        {text.trim() || pendingFiles.length > 0 || editingMsg ? (
          <Button type="submit" size="icon" disabled={sending} title="Send message">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        ) : (
          <VoiceRecorder onSendVoice={handleSendVoice} disabled={sending} />
        )}
      </form>

      {/* Image Lightbox */}
      <Dialog open={Boolean(lightboxImage)} onOpenChange={() => setLightboxImage(null)}>
        <DialogContent className="max-w-3xl border-0 bg-black/90 p-2 text-white">
          {lightboxImage && (
            <div className="flex flex-col items-center gap-3">
              <img
                src={lightboxImage.url}
                alt={lightboxImage.name}
                className="max-h-[75vh] w-auto rounded-lg object-contain"
              />
              <div className="flex w-full items-center justify-between px-3 pb-2 text-xs">
                <span className="truncate">{lightboxImage.name}</span>
                <a
                  href={lightboxImage.url}
                  download={lightboxImage.name}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#3390EC] px-3 py-1.5 font-medium text-white"
                >
                  <Download className="h-3.5 w-3.5" /> Download
                </a>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Forward Message Dialog */}
      <Dialog open={Boolean(forwardMsg)} onOpenChange={() => setForwardMsg(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Forward Message To</DialogTitle>
          </DialogHeader>
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {allConversations.map((c) => {
              const other =
                c.type === 'private'
                  ? c.participants.find((p) => p._id !== user?._id)
                  : null;
              const label =
                c.type === 'saved'
                  ? 'Saved Messages'
                  : c.type === 'group'
                    ? c.groupName || 'Group'
                    : other?.fullName || 'User';
              const checked = forwardTargets.includes(c._id);
              return (
                <button
                  key={c._id}
                  type="button"
                  onClick={() =>
                    setForwardTargets((prev) =>
                      checked ? prev.filter((id) => id !== c._id) : [...prev, c._id]
                    )
                  }
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-accent"
                >
                  <UserAvatar
                    name={label}
                    src={c.type === 'group' ? c.groupImage : other?.profilePicture}
                    size="sm"
                  />
                  <span className="flex-1 truncate text-sm font-medium">{label}</span>
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                      checked
                        ? 'border-[#3390EC] bg-[#3390EC] text-white'
                        : 'border-muted-foreground/40'
                    }`}
                  >
                    {checked && <Check className="h-3 w-3" />}
                  </span>
                </button>
              );
            })}
          </div>
          <Button
            onClick={handleForwardSubmit}
            disabled={forwardTargets.length === 0}
            className="w-full"
          >
            Forward ({forwardTargets.length})
          </Button>
        </DialogContent>
      </Dialog>

      {/* Create Poll Dialog */}
      <Dialog open={pollOpen} onOpenChange={setPollOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Create Poll</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreatePoll} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Question
              </label>
              <Input
                value={pollQuestion}
                onChange={(e) => setPollQuestion(e.target.value)}
                placeholder="Ask a question..."
                required
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Options
              </label>
              {pollOptions.map((opt, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <Input
                    value={opt}
                    onChange={(e) =>
                      setPollOptions((prev) =>
                        prev.map((item, i) => (i === idx ? e.target.value : item))
                      )
                    }
                    placeholder={`Option ${idx + 1}`}
                  />
                  {pollOptions.length > 2 && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={() =>
                        setPollOptions((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              ))}
              {pollOptions.length < 10 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setPollOptions((prev) => [...prev, ''])}
                >
                  <Plus className="h-3.5 w-3.5" /> Add Option
                </Button>
              )}
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={pollMultiple}
                onChange={(e) => setPollMultiple(e.target.checked)}
                className="h-4 w-4 accent-[#3390EC]"
              />
              Allow multiple answers
            </label>

            <Button type="submit" className="w-full" disabled={sending}>
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Send Poll'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};

interface MessageActionsMenuProps {
  msg: Message;
  isOwn: boolean;
  onReply: () => void;
  onEdit: () => void;
  onForward: () => void;
  onCopy: () => void;
  onDelete: (scope: 'me' | 'everyone') => Promise<void>;
  onReact: (emoji: string) => Promise<void>;
  isPinned: boolean;
  onTogglePin: () => void;
}

const MessageActionsMenu: React.FC<MessageActionsMenuProps> = ({
  msg,
  isOwn,
  onReply,
  onEdit,
  onForward,
  onCopy,
  onDelete,
  onReact,
  isPinned,
  onTogglePin,
}) => {
  const [open, setOpen] = useState(false);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="rounded-full bg-card/80 p-1 text-muted-foreground shadow-sm hover:bg-card hover:text-foreground"
          aria-label="Message actions"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={isOwn ? 'end' : 'start'} className="w-48">
        <div className="flex items-center justify-between px-2 py-1.5">
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={async () => {
                setOpen(false);
                await onReact(emoji);
              }}
              className="rounded-md p-1 text-base transition-transform hover:scale-125 hover:bg-accent"
            >
              {emoji}
            </button>
          ))}
        </div>
        <DropdownMenuItem onClick={onReply}>
          <Reply className="h-4 w-4" /> Reply
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onTogglePin}>
          {isPinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
          {isPinned ? 'Unpin Message' : 'Pin Message'}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onForward}>
          <Forward className="h-4 w-4" /> Forward
        </DropdownMenuItem>
        {msg.content && (
          <DropdownMenuItem onClick={onCopy}>
            <Copy className="h-4 w-4" /> Copy Text
          </DropdownMenuItem>
        )}
        {isOwn && msg.messageType === 'text' && (
          <DropdownMenuItem onClick={onEdit}>
            <Edit3 className="h-4 w-4" /> Edit Message
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onClick={() => onDelete('me')}
          className="text-destructive focus:text-destructive"
        >
          <Trash2 className="h-4 w-4" /> Delete for Me
        </DropdownMenuItem>
        {isOwn && (
          <DropdownMenuItem
            onClick={() => onDelete('everyone')}
            className="text-destructive focus:text-destructive"
          >
            <Trash2 className="h-4 w-4" /> Delete for Everyone
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
