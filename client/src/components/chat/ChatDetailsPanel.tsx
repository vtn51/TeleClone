import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Bell,
  BellOff,
  Bookmark,
  Camera,
  Check,
  Edit3,
  Eraser,
  LogOut,
  Phone,
  Pin,
  Shield,
  ShieldOff,
  Trash2,
  UserMinus,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { conversationApi, userApi } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { useCall } from '@/context/CallContext';
import { Conversation, User } from '@/types';
import { formatLastSeen } from '@/utils/format';
import { UserAvatar } from '@/components/UserAvatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface ChatDetailsPanelProps {
  conversation: Conversation;
  onClose: () => void;
}

export const ChatDetailsPanel: React.FC<ChatDetailsPanelProps> = ({
  conversation,
  onClose,
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { startCall } = useCall();

  const [editingGroup, setEditingGroup] = useState(false);
  const [groupName, setGroupName] = useState(conversation.groupName || '');
  const [groupDescription, setGroupDescription] = useState(conversation.groupDescription || '');
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [selectedToAdd, setSelectedToAdd] = useState<string[]>([]);

  const isGroup = conversation.type === 'group';
  const isSaved = conversation.type === 'saved';
  const adminIds = new Set(
    (conversation.admins || []).map((a) => (typeof a === 'string' ? a : a._id))
  );
  const isAdmin = adminIds.has(user?._id || '');
  const isMuted = conversation.mutedBy?.includes(user?._id || '');
  const isPinned = conversation.pinnedBy?.includes(user?._id || '');
  const isArchived = conversation.archivedBy?.includes(user?._id || '');

  const otherUser: User | undefined =
    !isGroup && !isSaved
      ? conversation.participants.find((p) => p._id !== user?._id) || conversation.participants[0]
      : undefined;

  const { data: candidateUsers = [] } = useQuery({
    queryKey: ['add-member-search', memberSearch],
    queryFn: () => userApi.searchUsers(memberSearch),
    enabled: addMemberOpen && isGroup,
  });

  const existingIds = new Set(conversation.participants.map((p) => p._id));
  const nonMembers = candidateUsers.filter((u) => !existingIds.has(u._id));

  const refreshConv = () => {
    queryClient.invalidateQueries({ queryKey: ['conversation', conversation._id] });
    queryClient.invalidateQueries({ queryKey: ['conversations'] });
  };

  const handleGroupUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const fd = new FormData();
      fd.append('groupName', groupName.trim());
      fd.append('groupDescription', groupDescription.trim());
      await conversationApi.updateGroup(conversation._id, fd);
      refreshConv();
      setEditingGroup(false);
      toast.success('Group info updated');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Update failed');
    }
  };

  const handleGroupAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('groupImage', file);
      await conversationApi.updateGroup(conversation._id, fd);
      refreshConv();
      toast.success('Group photo updated');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Upload failed');
    }
  };

  const handleAddMembers = async () => {
    if (selectedToAdd.length === 0) return;
    try {
      await conversationApi.addMembers(conversation._id, selectedToAdd);
      refreshConv();
      setSelectedToAdd([]);
      setAddMemberOpen(false);
      toast.success('Members added to group');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to add members');
    }
  };

  return (
    <aside className="flex h-full w-full flex-col border-l border-border bg-background">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">
          {isSaved ? 'Saved Messages' : isGroup ? 'Group Info' : 'User Info'}
        </h2>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close details">
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Profile Header */}
        <div className="flex flex-col items-center text-center">
          <div className="relative">
            {isSaved ? (
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[#3390EC] text-white">
                <Bookmark className="h-9 w-9" />
              </div>
            ) : (
              <UserAvatar
                name={isGroup ? conversation.groupName || 'Group' : otherUser?.fullName || 'User'}
                src={isGroup ? conversation.groupImage : otherUser?.profilePicture}
                isOnline={!isGroup && otherUser?.isOnline}
                size="xl"
              />
            )}
            {isGroup && isAdmin && (
              <label className="absolute bottom-0 right-0 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-2 border-background bg-[#3390EC] text-white shadow hover:bg-[#287FD4]">
                <Camera className="h-4 w-4" />
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleGroupAvatarChange}
                />
              </label>
            )}
          </div>

          {!editingGroup ? (
            <>
              <h3 className="mt-3 text-lg font-bold">
                {isSaved ? 'Saved Messages' : isGroup ? conversation.groupName : otherUser?.fullName}
              </h3>
              <p className="text-xs text-muted-foreground">
                {isSaved
                  ? 'Personal cloud notes & forwarded messages'
                  : isGroup
                    ? `${conversation.participants.length} members`
                    : formatLastSeen(otherUser?.lastSeen, otherUser?.isOnline)}
              </p>
              {isGroup && isAdmin && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="mt-2 h-7 text-xs text-[#3390EC]"
                  onClick={() => {
                    setGroupName(conversation.groupName || '');
                    setGroupDescription(conversation.groupDescription || '');
                    setEditingGroup(true);
                  }}
                >
                  <Edit3 className="mr-1 h-3 w-3" /> Edit Group
                </Button>
              )}
            </>
          ) : (
            <form onSubmit={handleGroupUpdate} className="mt-3 w-full space-y-2.5 text-left">
              <Input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="Group name"
                required
              />
              <Textarea
                value={groupDescription}
                onChange={(e) => setGroupDescription(e.target.value)}
                placeholder="Group description"
                rows={3}
              />
              <div className="flex gap-2">
                <Button type="submit" size="sm" className="flex-1">
                  Save
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setEditingGroup(false)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </div>

        {/* Info Card */}
        <div className="space-y-3 rounded-2xl border border-border bg-secondary/40 p-3.5 text-sm">
          {isSaved ? (
            <p className="text-xs text-muted-foreground">
              Save messages, links, voice notes, and files here for easy access from any device.
            </p>
          ) : isGroup ? (
            <div>
              <p className="text-xs font-medium text-muted-foreground">Description</p>
              <p className="mt-0.5 text-sm">
                {conversation.groupDescription || 'No group description provided.'}
              </p>
            </div>
          ) : (
            <>
              {otherUser && (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="flex-1"
                    onClick={() => void startCall(otherUser, conversation._id, 'voice')}
                  >
                    <Phone className="h-3.5 w-3.5 text-[#3390EC]" /> Voice Call
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="flex-1"
                    onClick={() => void startCall(otherUser, conversation._id, 'video')}
                  >
                    <Video className="h-3.5 w-3.5 text-[#3390EC]" /> Video Call
                  </Button>
                </div>
              )}
              <div>
                <p className="text-xs font-medium text-muted-foreground">Username</p>
                <p className="mt-0.5 font-medium text-[#3390EC]">@{otherUser?.username}</p>
              </div>
              {otherUser?.bio && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Bio</p>
                  <p className="mt-0.5">{otherUser.bio}</p>
                </div>
              )}
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => otherUser && navigate(`/profile/${otherUser._id}`)}
              >
                Open Full Profile
              </Button>
            </>
          )}
        </div>

        {/* Quick Toggles */}
        <div className="space-y-1 rounded-2xl border border-border p-2">
          <button
            type="button"
            onClick={async () => {
              await conversationApi.toggleMute(conversation._id);
              refreshConv();
            }}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm hover:bg-accent"
          >
            {isMuted ? (
              <BellOff className="h-4 w-4 text-muted-foreground" />
            ) : (
              <Bell className="h-4 w-4 text-[#3390EC]" />
            )}
            <span className="flex-1 text-left">
              {isMuted ? 'Unmute Notifications' : 'Mute Notifications'}
            </span>
          </button>

          <button
            type="button"
            onClick={async () => {
              await conversationApi.togglePin(conversation._id);
              refreshConv();
            }}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm hover:bg-accent"
          >
            <Pin className="h-4 w-4 text-muted-foreground" />
            <span className="flex-1 text-left">
              {isPinned ? 'Unpin Conversation' : 'Pin Conversation'}
            </span>
          </button>

          <button
            type="button"
            onClick={async () => {
              await conversationApi.toggleArchive(conversation._id);
              refreshConv();
            }}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm hover:bg-accent"
          >
            <Archive className="h-4 w-4 text-muted-foreground" />
            <span className="flex-1 text-left">
              {isArchived ? 'Unarchive Chat' : 'Archive Chat'}
            </span>
          </button>
        </div>

        {/* Group Members Section */}
        {isGroup && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Members ({conversation.participants.length})
              </p>
              {isAdmin && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-[#3390EC]"
                  onClick={() => setAddMemberOpen(true)}
                >
                  <UserPlus className="mr-1 h-3.5 w-3.5" /> Add
                </Button>
              )}
            </div>

            <div className="space-y-1">
              {conversation.participants.map((member) => {
                const memberIsAdmin = adminIds.has(member._id);
                const isSelf = member._id === user?._id;
                return (
                  <div
                    key={member._id}
                    className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 hover:bg-secondary/60"
                  >
                    <button
                      type="button"
                      onClick={() => navigate(`/profile/${member._id}`)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <UserAvatar
                        name={member.fullName}
                        src={member.profilePicture}
                        isOnline={member.isOnline}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                          {member.fullName} {isSelf && '(You)'}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          @{member.username}
                        </p>
                      </div>
                    </button>
                    {memberIsAdmin && (
                      <span className="rounded-md bg-[#3390EC]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#3390EC]">
                        Admin
                      </span>
                    )}
                    {isAdmin && !isSelf && (
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          title={memberIsAdmin ? 'Remove Admin' : 'Make Admin'}
                          onClick={async () => {
                            try {
                              await conversationApi.setAdmin(
                                conversation._id,
                                member._id,
                                !memberIsAdmin
                              );
                              refreshConv();
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : 'Failed');
                            }
                          }}
                          className="rounded-full p-1 text-muted-foreground hover:bg-accent hover:text-[#3390EC]"
                        >
                          {memberIsAdmin ? (
                            <ShieldOff className="h-3.5 w-3.5" />
                          ) : (
                            <Shield className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          title="Remove from group"
                          onClick={async () => {
                            try {
                              await conversationApi.removeMember(conversation._id, member._id);
                              refreshConv();
                              toast.success('Member removed');
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : 'Failed');
                            }
                          }}
                          className="rounded-full p-1 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Danger Zone */}
        <div className="space-y-2 pt-2">
          <Button
            variant="outline"
            className="w-full"
            onClick={async () => {
              try {
                await conversationApi.clearMessages(conversation._id);
                queryClient.invalidateQueries({ queryKey: ['messages', conversation._id] });
                refreshConv();
                toast.success('Chat history cleared');
              } catch (err) {
                toast.error(err instanceof Error ? err.message : 'Failed to clear history');
              }
            }}
          >
            <Eraser className="h-4 w-4" /> Clear Chat History
          </Button>
          {isGroup && (
            <Button
              variant="outline"
              className="w-full text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={async () => {
                try {
                  await conversationApi.leaveGroup(conversation._id);
                  refreshConv();
                  toast.success('You left the group');
                  navigate('/');
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : 'Failed to leave group');
                }
              }}
            >
              <LogOut className="h-4 w-4" /> Leave Group
            </Button>
          )}
          {(!isGroup || isAdmin) && (
            <Button
              variant="destructive"
              className="w-full"
              onClick={async () => {
                try {
                  await conversationApi.deleteConversation(conversation._id);
                  refreshConv();
                  toast.success(isGroup ? 'Group deleted' : 'Chat deleted');
                  navigate('/');
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : 'Delete failed');
                }
              }}
            >
              <Trash2 className="h-4 w-4" /> {isGroup ? 'Delete Group' : 'Delete Chat'}
            </Button>
          )}
        </div>
      </div>

      {/* Add Members Modal */}
      <Dialog open={addMemberOpen} onOpenChange={setAddMemberOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add Group Members</DialogTitle>
          </DialogHeader>
          <Input
            placeholder="Search users..."
            value={memberSearch}
            onChange={(e) => setMemberSearch(e.target.value)}
          />
          <div className="max-h-60 space-y-1 overflow-y-auto">
            {nonMembers.map((candidate) => {
              const checked = selectedToAdd.includes(candidate._id);
              return (
                <button
                  key={candidate._id}
                  type="button"
                  onClick={() =>
                    setSelectedToAdd((prev) =>
                      checked
                        ? prev.filter((id) => id !== candidate._id)
                        : [...prev, candidate._id]
                    )
                  }
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-accent"
                >
                  <UserAvatar
                    name={candidate.fullName}
                    src={candidate.profilePicture}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{candidate.fullName}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      @{candidate.username}
                    </p>
                  </div>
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
            {nonMembers.length === 0 && (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No matching users to add.
              </p>
            )}
          </div>
          <Button
            onClick={handleAddMembers}
            disabled={selectedToAdd.length === 0}
            className="w-full"
          >
            Add Selected ({selectedToAdd.length})
          </Button>
        </DialogContent>
      </Dialog>
    </aside>
  );
};
