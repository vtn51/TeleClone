import { NextFunction, Response } from 'express';
import mongoose from 'mongoose';
import { Conversation } from '../models/Conversation';
import { Message } from '../models/Message';
import { User } from '../models/User';
import { Notification } from '../models/Notification';
import { AuthenticatedRequest } from '../types';
import { ApiError } from '../utils/ApiError';
import { storageService } from '../services/storage.service';
import { socketManager } from '../sockets/socketManager';

function populateConversationQuery<T>(query: mongoose.Query<T, unknown>) {
  return query
    .populate('participants', 'fullName username profilePicture bio isOnline lastSeen')
    .populate('admins', 'fullName username profilePicture')
    .populate({
      path: 'lastMessage',
      populate: { path: 'senderId', select: 'fullName username' },
    })
    .populate({
      path: 'pinnedMessage',
      select: 'content messageType senderId attachments isDeletedForEveryone poll createdAt',
      populate: { path: 'senderId', select: 'fullName username' },
    });
}

export async function getConversations(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const archivedParam = req.query.archived === 'true';

    const filter: Record<string, unknown> = {
      participants: userId,
      deletedBy: { $ne: userId },
      archivedBy: archivedParam ? userId : { $ne: userId },
    };

    const conversations = await populateConversationQuery(
      Conversation.find(filter).sort({ lastMessageAt: -1, updatedAt: -1 })
    );

    const sorted = (conversations as unknown as Array<{
      pinnedBy: mongoose.Types.ObjectId[];
      lastMessageAt: Date;
      toJSON: () => Record<string, unknown>;
    }>)
      .sort((a, b) => {
        const aPinned = a.pinnedBy.some((id) => id.toString() === userId) ? 1 : 0;
        const bPinned = b.pinnedBy.some((id) => id.toString() === userId) ? 1 : 0;
        if (aPinned !== bPinned) return bPinned - aPinned;
        return new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
      })
      .map((c) => c.toJSON());

    res.json({ success: true, conversations: sorted });
  } catch (error) {
    next(error);
  }
}

export async function getConversationById(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const conv = await populateConversationQuery(
      Conversation.findOne({ _id: req.params.id, participants: userId })
    );

    if (!conv) {
      throw new ApiError(404, 'Conversation not found.');
    }

    res.json({ success: true, conversation: conv });
  } catch (error) {
    next(error);
  }
}

export async function createOrGetPrivateConversation(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const { recipientId } = req.body as { recipientId: string };

    if (recipientId === userId) {
      throw new ApiError(400, 'Cannot create a private conversation with yourself.');
    }

    const recipient = await User.findById(recipientId);
    if (!recipient) {
      throw new ApiError(404, 'Recipient user not found.');
    }

    let conv = await Conversation.findOne({
      type: 'private',
      participants: { $all: [userId, recipientId], $size: 2 },
    });

    if (conv) {
      if (conv.deletedBy.some((id) => id.toString() === userId)) {
        conv.deletedBy = conv.deletedBy.filter((id) => id.toString() !== userId);
        await conv.save();
      }
    } else {
      conv = await Conversation.create({
        type: 'private',
        participants: [userId, recipientId],
        createdBy: userId,
        lastMessageAt: new Date(),
      });

      socketManager.joinUserSocketsToConversation(userId, conv._id.toString());
      socketManager.joinUserSocketsToConversation(recipientId, conv._id.toString());
    }

    const populated = await populateConversationQuery(Conversation.findById(conv._id));
    res.status(201).json({ success: true, conversation: populated });
  } catch (error) {
    next(error);
  }
}

export async function createGroup(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const { groupName, groupDescription } = req.body as {
      groupName: string;
      groupDescription?: string;
      memberIds?: string[] | string;
    };

    const rawInput = req.body.memberIds as unknown;
    let memberList: string[] = [];
    if (Array.isArray(rawInput)) {
      memberList = rawInput.map((item) => String(item).trim()).filter(Boolean);
    } else if (typeof rawInput === 'string') {
      try {
        const parsed = JSON.parse(rawInput);
        memberList = Array.isArray(parsed)
          ? parsed.map((item) => String(item).trim()).filter(Boolean)
          : [];
      } catch {
        memberList = rawInput
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }
    }

    const uniqueMembers = Array.from(new Set([userId, ...memberList]));
    if (uniqueMembers.length < 2) {
      throw new ApiError(400, 'A group must have at least 2 members.');
    }

    const validCount = await User.countDocuments({ _id: { $in: uniqueMembers } });
    if (validCount !== uniqueMembers.length) {
      throw new ApiError(400, 'One or more selected members do not exist.');
    }

    let groupImage = '';
    if (req.file) {
      const saved = await storageService.saveFile({
        buffer: req.file.buffer,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        size: req.file.size,
        folder: 'groups',
      });
      groupImage = saved.url;
    }

    const conv = await Conversation.create({
      type: 'group',
      participants: uniqueMembers,
      admins: [userId],
      createdBy: userId,
      groupName,
      groupDescription: groupDescription || '',
      groupImage,
      lastMessageAt: new Date(),
    });

    for (const memberId of uniqueMembers) {
      socketManager.joinUserSocketsToConversation(memberId, conv._id.toString());
      socketManager.emitToUser(memberId, 'conversation:updated', {
        conversationId: conv._id.toString(),
      });
      if (memberId !== userId) {
        const notif = await Notification.create({
          userId: memberId,
          type: 'group_add',
          conversationId: conv._id,
          senderId: userId,
          message: `You were added to group "${groupName}"`,
        });
        socketManager.emitToUser(memberId, 'notification:new', notif);
      }
    }

    const populated = await populateConversationQuery(Conversation.findById(conv._id));
    res.status(201).json({ success: true, conversation: populated });
  } catch (error) {
    next(error);
  }
}

export async function updateGroup(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const conv = await Conversation.findOne({
      _id: req.params.id,
      type: 'group',
      participants: userId,
    });
    if (!conv) {
      throw new ApiError(404, 'Group not found.');
    }

    const isAdmin = conv.admins.some((a) => a.toString() === userId);
    if (!isAdmin) {
      throw new ApiError(403, 'Only group admins can update group details.');
    }

    const { groupName, groupDescription } = req.body as {
      groupName?: string;
      groupDescription?: string;
    };

    if (groupName !== undefined) conv.groupName = groupName;
    if (groupDescription !== undefined) conv.groupDescription = groupDescription;

    if (req.file) {
      if (conv.groupImage && conv.groupImage.startsWith('/uploads/')) {
        await storageService.deleteFile(conv.groupImage);
      }
      const saved = await storageService.saveFile({
        buffer: req.file.buffer,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        size: req.file.size,
        folder: 'groups',
      });
      conv.groupImage = saved.url;
    }

    await conv.save();
    const populated = await populateConversationQuery(Conversation.findById(conv._id));
    socketManager.emitToConversation(conv._id.toString(), 'conversation:updated', {
      conversationId: conv._id.toString(),
    });

    res.json({ success: true, conversation: populated });
  } catch (error) {
    next(error);
  }
}

export async function addGroupMembers(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const { memberIds } = req.body as { memberIds: string[] };

    const conv = await Conversation.findOne({
      _id: req.params.id,
      type: 'group',
      participants: userId,
    });
    if (!conv) {
      throw new ApiError(404, 'Group not found.');
    }

    const isAdmin = conv.admins.some((a) => a.toString() === userId);
    if (!isAdmin) {
      throw new ApiError(403, 'Only group admins can add members.');
    }

    const existingSet = new Set(conv.participants.map((p) => p.toString()));
    const newMemberIds = memberIds.filter((id) => !existingSet.has(id));

    if (newMemberIds.length > 0) {
      await Conversation.findByIdAndUpdate(conv._id, {
        $addToSet: { participants: { $each: newMemberIds } },
      });

      for (const mId of newMemberIds) {
        socketManager.joinUserSocketsToConversation(mId, conv._id.toString());
        socketManager.emitToUser(mId, 'conversation:updated', {
          conversationId: conv._id.toString(),
        });
        const notif = await Notification.create({
          userId: mId,
          type: 'group_add',
          conversationId: conv._id,
          senderId: userId,
          message: `You were added to "${conv.groupName}"`,
        });
        socketManager.emitToUser(mId, 'notification:new', notif);
      }
    }

    socketManager.emitToConversation(conv._id.toString(), 'conversation:updated', {
      conversationId: conv._id.toString(),
    });

    const populated = await populateConversationQuery(Conversation.findById(conv._id));
    res.json({ success: true, conversation: populated });
  } catch (error) {
    next(error);
  }
}

export async function removeGroupMember(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const targetUserId = req.params.userId;

    const conv = await Conversation.findOne({
      _id: req.params.id,
      type: 'group',
      participants: userId,
    });
    if (!conv) {
      throw new ApiError(404, 'Group not found.');
    }

    const isAdmin = conv.admins.some((a) => a.toString() === userId);
    if (!isAdmin) {
      throw new ApiError(403, 'Only group admins can remove members.');
    }
    if (targetUserId === conv.createdBy.toString() && userId !== targetUserId) {
      throw new ApiError(403, 'Cannot remove the group creator.');
    }

    await Conversation.findByIdAndUpdate(conv._id, {
      $pull: { participants: targetUserId, admins: targetUserId },
    });

    socketManager.emitToUser(targetUserId, 'conversation:deleted', {
      conversationId: conv._id.toString(),
    });
    socketManager.emitToConversation(conv._id.toString(), 'conversation:updated', {
      conversationId: conv._id.toString(),
    });

    const populated = await populateConversationQuery(Conversation.findById(conv._id));
    res.json({ success: true, conversation: populated });
  } catch (error) {
    next(error);
  }
}

export async function toggleGroupAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const targetUserId = req.params.userId;
    const makeAdmin = req.method === 'POST';

    const conv = await Conversation.findOne({
      _id: req.params.id,
      type: 'group',
      participants: userId,
    });
    if (!conv) {
      throw new ApiError(404, 'Group not found.');
    }

    if (!conv.admins.some((a) => a.toString() === userId)) {
      throw new ApiError(403, 'Only admins can manage administrator roles.');
    }
    if (!conv.participants.some((p) => p.toString() === targetUserId)) {
      throw new ApiError(400, 'Target user is not a member of this group.');
    }

    if (makeAdmin) {
      await Conversation.findByIdAndUpdate(conv._id, {
        $addToSet: { admins: targetUserId },
      });
    } else {
      if (targetUserId === conv.createdBy.toString()) {
        throw new ApiError(400, 'Cannot demote the group creator.');
      }
      await Conversation.findByIdAndUpdate(conv._id, {
        $pull: { admins: targetUserId },
      });
    }

    socketManager.emitToConversation(conv._id.toString(), 'conversation:updated', {
      conversationId: conv._id.toString(),
    });

    const populated = await populateConversationQuery(Conversation.findById(conv._id));
    res.json({ success: true, conversation: populated });
  } catch (error) {
    next(error);
  }
}

export async function leaveGroup(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const conv = await Conversation.findOne({
      _id: req.params.id,
      type: 'group',
      participants: userId,
    });
    if (!conv) {
      throw new ApiError(404, 'Group not found.');
    }

    const remainingParticipants = conv.participants.filter((p) => p.toString() !== userId);
    if (remainingParticipants.length === 0) {
      await Message.deleteMany({ conversationId: conv._id });
      await conv.deleteOne();
      res.json({ success: true, message: 'Group deleted as no members remain.' });
      return;
    }

    let remainingAdmins = conv.admins.filter((a) => a.toString() !== userId);
    if (remainingAdmins.length === 0) {
      remainingAdmins = [remainingParticipants[0]];
    }

    conv.participants = remainingParticipants;
    conv.admins = remainingAdmins;
    await conv.save();

    socketManager.emitToUser(userId, 'conversation:deleted', {
      conversationId: conv._id.toString(),
    });
    socketManager.emitToConversation(conv._id.toString(), 'conversation:updated', {
      conversationId: conv._id.toString(),
    });

    res.json({ success: true, message: 'You have left the group.' });
  } catch (error) {
    next(error);
  }
}

export async function deleteConversation(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const conv = await Conversation.findOne({
      _id: req.params.id,
      participants: userId,
    });
    if (!conv) {
      throw new ApiError(404, 'Conversation not found.');
    }

    if (conv.type === 'group') {
      const isAdmin = conv.admins.some((a) => a.toString() === userId);
      if (!isAdmin) {
        throw new ApiError(403, 'Only group admins can delete this group.');
      }

      const memberIds = conv.participants.map((p) => p.toString());
      await Message.deleteMany({ conversationId: conv._id });
      await Notification.deleteMany({ conversationId: conv._id });
      await conv.deleteOne();

      for (const mId of memberIds) {
        socketManager.emitToUser(mId, 'conversation:deleted', {
          conversationId: conv._id.toString(),
        });
      }

      res.json({ success: true, message: 'Group deleted permanently.' });
      return;
    }

    await Conversation.findByIdAndUpdate(conv._id, {
      $addToSet: { deletedBy: userId },
    });
    await Message.updateMany(
      { conversationId: conv._id },
      { $addToSet: { deletedFor: userId } }
    );

    socketManager.emitToUser(userId, 'conversation:deleted', {
      conversationId: conv._id.toString(),
    });

    res.json({ success: true, message: 'Conversation deleted.' });
  } catch (error) {
    next(error);
  }
}

async function toggleUserArrayFlag(
  convId: string,
  userId: string,
  field: 'pinnedBy' | 'archivedBy' | 'mutedBy'
) {
  const conv = await Conversation.findOne({ _id: convId, participants: userId });
  if (!conv) {
    throw new ApiError(404, 'Conversation not found.');
  }

  const exists = conv[field].some((id) => id.toString() === userId);
  if (exists) {
    conv[field] = conv[field].filter((id) => id.toString() !== userId);
  } else {
    conv[field].push(new mongoose.Types.ObjectId(userId));
  }
  await conv.save();
  return { conv, active: !exists };
}

export async function togglePinConversation(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { active } = await toggleUserArrayFlag(req.params.id, req.user!.userId, 'pinnedBy');
    res.json({ success: true, pinned: active });
  } catch (error) {
    next(error);
  }
}

export async function toggleArchiveConversation(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { active } = await toggleUserArrayFlag(req.params.id, req.user!.userId, 'archivedBy');
    res.json({ success: true, archived: active });
  } catch (error) {
    next(error);
  }
}

export async function toggleMuteConversation(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { active } = await toggleUserArrayFlag(req.params.id, req.user!.userId, 'mutedBy');
    res.json({ success: true, muted: active });
  } catch (error) {
    next(error);
  }
}

export async function getOrCreateSavedMessages(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    let conv = await Conversation.findOne({
      type: 'saved',
      participants: userId,
    });

    if (conv) {
      if (conv.deletedBy.some((id) => id.toString() === userId)) {
        conv.deletedBy = conv.deletedBy.filter((id) => id.toString() !== userId);
        await conv.save();
      }
    } else {
      conv = await Conversation.create({
        type: 'saved',
        participants: [userId],
        createdBy: userId,
        lastMessageAt: new Date(),
      });
      socketManager.joinUserSocketsToConversation(userId, conv._id.toString());
    }

    const populated = await populateConversationQuery(Conversation.findById(conv._id));
    res.status(200).json({ success: true, conversation: populated });
  } catch (error) {
    next(error);
  }
}

export async function pinMessageInConversation(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const { messageId } = req.body as { messageId: string | null };

    const conv = await Conversation.findOne({ _id: req.params.id, participants: userId });
    if (!conv) {
      throw new ApiError(404, 'Conversation not found.');
    }

    if (messageId) {
      const msg = await Message.findOne({
        _id: messageId,
        conversationId: conv._id,
        isDeletedForEveryone: false,
      });
      if (!msg) {
        throw new ApiError(404, 'Message not found in this conversation.');
      }
      conv.pinnedMessage = msg._id;
    } else {
      conv.pinnedMessage = undefined;
    }

    await conv.save();
    const populated = await populateConversationQuery(Conversation.findById(conv._id));

    for (const pId of conv.participants) {
      socketManager.emitToUser(pId.toString(), 'conversation:updated', {
        conversationId: conv._id.toString(),
      });
    }

    res.json({ success: true, conversation: populated });
  } catch (error) {
    next(error);
  }
}

export async function clearConversationMessages(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const conv = await Conversation.findOne({ _id: req.params.id, participants: userId });
    if (!conv) {
      throw new ApiError(404, 'Conversation not found.');
    }

    await Message.updateMany(
      { conversationId: conv._id },
      { $addToSet: { deletedFor: userId } }
    );
    conv.unreadCounts.set(userId, 0);
    await conv.save();

    socketManager.emitToUser(userId, 'conversation:updated', {
      conversationId: conv._id.toString(),
    });

    res.json({ success: true, message: 'Chat history cleared.' });
  } catch (error) {
    next(error);
  }
}
