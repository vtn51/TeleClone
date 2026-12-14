import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Loader2,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Trash2,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { callApi } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { useCall } from '@/context/CallContext';
import { CallLogItem } from '@/types';
import { formatConversationTime } from '@/utils/format';
import { SubPageLayout } from '@/layouts/SubPageLayout';
import { UserAvatar } from '@/components/UserAvatar';
import { Button } from '@/components/ui/button';

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export const CallsPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { startCall } = useCall();

  const { data: calls = [], isLoading } = useQuery({
    queryKey: ['calls'],
    queryFn: callApi.list,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => callApi.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['calls'] });
      toast.success('Call entry removed');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const renderStatus = (item: CallLogItem, isOutgoing: boolean) => {
    const isMissed = item.status === 'missed' || item.status === 'declined';
    const Icon = isMissed ? PhoneMissed : isOutgoing ? PhoneOutgoing : PhoneIncoming;
    const label =
      item.status === 'completed'
        ? `${isOutgoing ? 'Outgoing' : 'Incoming'} • ${formatDuration(item.durationSeconds)}`
        : item.status === 'missed'
          ? isOutgoing
            ? 'Unanswered'
            : 'Missed'
          : item.status === 'declined'
            ? 'Declined'
            : 'Cancelled';

    return (
      <span
        className={`flex items-center gap-1.5 text-xs ${
          isMissed && !isOutgoing ? 'font-medium text-rose-500' : 'text-muted-foreground'
        }`}
      >
        <Icon className="h-3.5 w-3.5" />
        {label}
      </span>
    );
  };

  return (
    <SubPageLayout title="Calls">
      <div className="rounded-2xl border border-border bg-card shadow-sm">
        {isLoading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-7 w-7 animate-spin text-[#3390EC]" />
          </div>
        ) : calls.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <Phone className="mx-auto mb-3 h-10 w-10 text-muted-foreground/40" />
            <p className="text-sm font-medium">No recent calls</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Start a voice or video call from any private chat.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {calls.map((item) => {
              const isOutgoing = item.callerId?._id === user?._id;
              const peer = isOutgoing ? item.calleeId : item.callerId;
              if (!peer) return null;

              return (
                <div
                  key={item._id}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-secondary/40"
                >
                  <button
                    type="button"
                    onClick={() => navigate(`/chat/${item.conversationId}`)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <UserAvatar
                      name={peer.fullName}
                      src={peer.profilePicture}
                      isOnline={peer.isOnline}
                      size="md"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{peer.fullName}</p>
                      <div className="mt-0.5 flex items-center gap-2">
                        {renderStatus(item, isOutgoing)}
                        <span className="text-[11px] text-muted-foreground">
                          • {formatConversationTime(item.createdAt)}
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => void startCall(peer, item.conversationId, 'voice')}
                      title="Voice call"
                      className="text-[#3390EC]"
                    >
                      <Phone className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => void startCall(peer, item.conversationId, 'video')}
                      title="Video call"
                      className="text-[#3390EC]"
                    >
                      <Video className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => deleteMutation.mutate(item._id)}
                      title="Delete call log"
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </SubPageLayout>
  );
};
