import { NextFunction, Response } from 'express';
import mongoose from 'mongoose';
import { Conversation } from '../models/Conversation';
import { Message } from '../models/Message';
import { Notification } from '../models/Notification';
import { User } from '../models/User';
import { AttachmentMetadata, AuthenticatedRequest, MessageType } from '../types';
import { ApiError } from '../utils/ApiError';
import { storageService } from '../services/storage.service';
import { socketManager } from '../sockets/socketManager';

function inferMessageType(mimeType: string, requestedType?: string): MessageType {
  if (requestedType === 'voice') return 'voice';
  if (mimeType === 'image/gif') return 'gif';
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  return 'document';
}

export async function getMessages(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const { conversationId } = req.params;
    const limit = Math.min(Math.max(parseInt(String(req.query.limit || '40'), 10), 1), 100);
    const before = req.query.before ? String(req.query.before) : undefined;
    const search = String(req.query.search || '').trim();

    const conv = await Conversation.findOne({ _id: conversationId, participants: userId });
    if (!conv) {
      throw new ApiError(404, 'Conversation not found or access denied.');
    }

    const filter: Record<string, unknown> = {
      conversationId,
      deletedFor: { $ne: userId },
    };

    if (before) {
      const beforeDate = new Date(before);
      if (!Number.isNaN(beforeDate.getTime())) {
        filter.createdAt = { $lt: beforeDate };
      }
    }

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.content = new RegExp(escaped, 'i');
      filter.isDeletedForEveryone = false;
    }

    const messages = await Message.find(filter)
      .sort({ createdAt: -1 })
      .limit(limit + 1)
      .populate('senderId', 'fullName username profilePicture isOnline lastSeen')
      .populate({
        path: 'replyTo',
        select: 'content messageType senderId attachments isDeletedForEveryone',
        populate: { path: 'senderId', select: 'fullName username' },
      });

    const hasMore = messages.length > limit;
    const sliced = hasMore ? messages.slice(0, limit) : messages;
    const ordered = sliced.reverse();

    res.json({
      success: true,
      messages: ordered,
      hasMore,
      nextCursor: ordered.length > 0 ? ordered[0].createdAt : null,
    });
  } catch (error) {
    next(error);
  }
}

export async function uploadMessageFiles(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      throw new ApiError(400, 'No files were uploaded.');
    }

    const requestedType = req.body?.messageType as string | undefined;
    const duration = req.body?.duration ? Number(req.body.duration) : undefined;
    const folder = requestedType === 'voice' ? 'voice' : 'attachments';

    const uploaded: AttachmentMetadata[] = [];
    for (const file of files) {
      const saved = await storageService.saveFile({
        buffer: file.buffer,
        originalName: file.originalname,
        mimeType: file.mimetype,
        size: file.size,
        folder,
        duration,
      });
      uploaded.push(saved);
    }

    const detectedType = inferMessageType(files[0].mimetype, requestedType);
    res.status(201).json({
      success: true,
      attachments: uploaded,
      suggestedMessageType: detectedType,
    });
  } catch (error) {
    next(error);
  }
}

export async function sendMessage(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const { conversationId, messageType, content, replyTo, attachments, poll } = req.body as {
      conversationId: string;
      messageType: MessageType;
      content: string;
      replyTo?: string | null;
      attachments: AttachmentMetadata[];
      poll?: {
        question: string;
        options: string[];
        allowsMultipleAnswers?: boolean;
      };
    };

    if (messageType === 'poll') {
      if (!poll || !poll.question?.trim() || !poll.options || poll.options.length < 2) {
        throw new ApiError(400, 'Poll requires a question and at least 2 options.');
      }
    } else if (!content.trim() && attachments.length === 0) {
      throw new ApiError(400, 'Message must include text or at least one attachment.');
    }

    const conv = await Conversation.findOne({ _id: conversationId, participants: userId });
    if (!conv) {
      throw new ApiError(404, 'Conversation not found or access denied.');
    }

    const onlineRecipients = conv.participants
      .map((p) => p.toString())
      .filter((pId) => pId !== userId && socketManager.isUserOnline(pId));

    const message = await Message.create({
      conversationId: conv._id,
      senderId: userId,
      messageType,
      content: messageType === 'poll' ? poll!.question.trim() : content.trim(),
      attachments,
      replyTo: replyTo || undefined,
      poll:
        messageType === 'poll'
          ? {
              question: poll!.question.trim(),
              options: poll!.options.map((opt) => ({ text: opt.trim(), votes: [] })),
              allowsMultipleAnswers: Boolean(poll!.allowsMultipleAnswers),
              isClosed: false,
            }
          : undefined,
      status: onlineRecipients.length > 0 ? 'delivered' : 'sent',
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

    socketManager.emitToConversation(conv._id.toString(), 'message:new', populated);

    const sender = await User.findById(userId).select('username fullName');
    for (const pId of conv.participants) {
      const pStr = pId.toString();
      socketManager.emitToUser(pStr, 'conversation:updated', {
        conversationId: conv._id.toString(),
      });
      if (pStr !== userId && !conv.mutedBy.some((m) => m.toString() === pStr)) {
        const preview =
          content.trim() || (messageType !== 'text' ? `Sent a ${messageType}` : 'New message');
        const notif = await Notification.create({
          userId: pStr,
          type: 'message',
          conversationId: conv._id,
          senderId: userId,
          message: `${sender?.username || 'Someone'}: ${preview.slice(0, 120)}`,
        });
        const populatedNotif = await Notification.findById(notif._id)
          .populate('senderId', 'fullName username profilePicture')
          .populate('conversationId', 'type groupName');
        socketManager.emitToUser(pStr, 'notification:new', populatedNotif);
      }
    }

    res.status(201).json({ success: true, message: populated });
  } catch (error) {
    next(error);
  }
}

export async function editMessage(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const { content } = req.body as { content: string };

    const message = await Message.findById(req.params.id);
    if (!message) {
      throw new ApiError(404, 'Message not found.');
    }
    if (message.senderId.toString() !== userId) {
      throw new ApiError(403, 'You can only edit your own messages.');
    }
    if (message.isDeletedForEveryone) {
      throw new ApiError(400, 'Cannot edit a deleted message.');
    }

    message.content = content.trim();
    message.editedAt = new Date();
    await message.save();

    const populated = await Message.findById(message._id)
      .populate('senderId', 'fullName username profilePicture isOnline lastSeen')
      .populate({
        path: 'replyTo',
        select: 'content messageType senderId attachments isDeletedForEveryone',
        populate: { path: 'senderId', select: 'fullName username' },
      });

    socketManager.emitToConversation(
      message.conversationId.toString(),
      'message:updated',
      populated
    );

    res.json({ success: true, message: populated });
  } catch (error) {
    next(error);
  }
}

export async function deleteMessage(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const scope = req.query.scope === 'everyone' ? 'everyone' : 'me';

    const message = await Message.findById(req.params.id);
    if (!message) {
      throw new ApiError(404, 'Message not found.');
    }

    const conv = await Conversation.findOne({
      _id: message.conversationId,
      participants: userId,
    });
    if (!conv) {
      throw new ApiError(403, 'Access denied.');
    }

    if (scope === 'everyone') {
      const isSender = message.senderId.toString() === userId;
      const isGroupAdmin =
        conv.type === 'group' && conv.admins.some((a) => a.toString() === userId);
      if (!isSender && !isGroupAdmin) {
        throw new ApiError(403, 'You can only delete your own messages for everyone.');
      }

      message.isDeletedForEveryone = true;
      message.content = 'This message was deleted';
      message.attachments = [];
      await message.save();

      socketManager.emitToConversation(conv._id.toString(), 'message:deleted', {
        messageId: message._id.toString(),
        conversationId: conv._id.toString(),
        scope: 'everyone',
      });
    } else {
      await Message.findByIdAndUpdate(message._id, {
        $addToSet: { deletedFor: userId },
      });
      socketManager.emitToUser(userId, 'message:deleted', {
        messageId: message._id.toString(),
        conversationId: conv._id.toString(),
        scope: 'me',
      });
    }

    res.json({ success: true, scope });
  } catch (error) {
    next(error);
  }
}

export async function reactToMessage(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const { emoji } = req.body as { emoji: string };

    const message = await Message.findById(req.params.id);
    if (!message) {
      throw new ApiError(404, 'Message not found.');
    }

    const isMember = await Conversation.exists({
      _id: message.conversationId,
      participants: userId,
    });
    if (!isMember) {
      throw new ApiError(403, 'Access denied.');
    }

    const userObjId = new mongoose.Types.ObjectId(userId);
    const existingReaction = message.reactions.find((r) => r.emoji === emoji);

    if (existingReaction) {
      const hasReacted = existingReaction.userIds.some((id) => id.toString() === userId);
      if (hasReacted) {
        existingReaction.userIds = existingReaction.userIds.filter(
          (id) => id.toString() !== userId
        );
        if (existingReaction.userIds.length === 0) {
          message.reactions = message.reactions.filter((r) => r.emoji !== emoji);
        }
      } else {
        existingReaction.userIds.push(userObjId);
      }
    } else {
      message.reactions.push({ emoji, userIds: [userObjId] });
    }

    await message.save();

    socketManager.emitToConversation(message.conversationId.toString(), 'message:reaction', {
      messageId: message._id.toString(),
      conversationId: message.conversationId.toString(),
      reactions: message.reactions,
    });

    res.json({ success: true, reactions: message.reactions });
  } catch (error) {
    next(error);
  }
}

export async function forwardMessage(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const { targetConversationIds } = req.body as { targetConversationIds: string[] };

    const source = await Message.findById(req.params.id).populate('senderId', 'fullName username');
    if (!source || source.isDeletedForEveryone) {
      throw new ApiError(404, 'Source message not found.');
    }

    const hasSourceAccess = await Conversation.exists({
      _id: source.conversationId,
      participants: userId,
    });
    if (!hasSourceAccess) {
      throw new ApiError(403, 'Access denied to source message.');
    }

    const originalSender = source.senderId as unknown as { _id: mongoose.Types.ObjectId; fullName: string };
    const createdMessages = [];

    for (const targetConvId of targetConversationIds) {
      const conv = await Conversation.findOne({ _id: targetConvId, participants: userId });
      if (!conv) continue;

      const onlineRecipients = conv.participants
        .map((p) => p.toString())
        .filter((pId) => pId !== userId && socketManager.isUserOnline(pId));

      const forwarded = await Message.create({
        conversationId: conv._id,
        senderId: userId,
        messageType: source.messageType,
        content: source.content,
        attachments: source.attachments,
        forwardedFrom: {
          messageId: source._id,
          senderId: originalSender._id,
          senderName: originalSender.fullName,
        },
        status: onlineRecipients.length > 0 ? 'delivered' : 'sent',
        deliveredTo: onlineRecipients,
        readBy: [userId],
      });

      conv.lastMessage = forwarded._id;
      conv.lastMessageAt = forwarded.createdAt;
      conv.deletedBy = [];
      for (const pId of conv.participants) {
        const pStr = pId.toString();
        if (pStr !== userId) {
          conv.unreadCounts.set(pStr, (conv.unreadCounts.get(pStr) || 0) + 1);
        }
      }
      await conv.save();

      const populated = await Message.findById(forwarded._id).populate(
        'senderId',
        'fullName username profilePicture isOnline lastSeen'
      );

      socketManager.emitToConversation(conv._id.toString(), 'message:new', populated);
      for (const pId of conv.participants) {
        socketManager.emitToUser(pId.toString(), 'conversation:updated', {
          conversationId: conv._id.toString(),
        });
      }
      createdMessages.push(populated);
    }

    res.status(201).json({ success: true, messages: createdMessages });
  } catch (error) {
    next(error);
  }
}

export async function markConversationRead(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const { conversationId } = req.params;

    const conv = await Conversation.findOne({ _id: conversationId, participants: userId });
    if (!conv) {
      throw new ApiError(404, 'Conversation not found.');
    }

    const unread = await Message.find({
      conversationId: conv._id,
      senderId: { $ne: userId },
      readBy: { $ne: userId },
    }).select('_id');

    if (unread.length > 0) {
      const ids = unread.map((m) => m._id);
      await Message.updateMany(
        { _id: { $in: ids } },
        { $set: { status: 'read' }, $addToSet: { readBy: userId, deliveredTo: userId } }
      );
      socketManager.emitToConversation(conv._id.toString(), 'message:status', {
        conversationId: conv._id.toString(),
        messageIds: ids.map((id) => id.toString()),
        status: 'read',
        readByUserId: userId,
      });
    }

    conv.unreadCounts.set(userId, 0);
    await conv.save();

    res.json({ success: true });
  } catch (error) {
    next(error);
  }
}

export async function votePoll(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const { optionIndexes } = req.body as { optionIndexes: number[] };

    const message = await Message.findById(req.params.id);
    if (!message || message.messageType !== 'poll' || !message.poll) {
      throw new ApiError(404, 'Poll message not found.');
    }

    const conv = await Conversation.findOne({
      _id: message.conversationId,
      participants: userId,
    });
    if (!conv) {
      throw new ApiError(403, 'Access denied.');
    }

    if (message.poll.isClosed) {
      throw new ApiError(400, 'This poll is closed.');
    }

    const uniqueIndexes = Array.from(new Set(optionIndexes)).filter(
      (idx) => idx >= 0 && idx < message.poll!.options.length
    );

    if (!message.poll.allowsMultipleAnswers && uniqueIndexes.length > 1) {
      throw new ApiError(400, 'This poll only allows a single selection.');
    }

    const userObjectId = new mongoose.Types.ObjectId(userId);
    for (let i = 0; i < message.poll.options.length; i++) {
      const opt = message.poll.options[i];
      const hasVoted = opt.votes.some((v) => v.toString() === userId);
      const shouldVote = uniqueIndexes.includes(i);
      if (shouldVote && !hasVoted) {
        opt.votes.push(userObjectId);
      } else if (!shouldVote && hasVoted) {
        opt.votes = opt.votes.filter((v) => v.toString() !== userId);
      }
    }

    message.markModified('poll');
    await message.save();

    const populated = await Message.findById(message._id)
      .populate('senderId', 'fullName username profilePicture isOnline lastSeen')
      .populate({
        path: 'replyTo',
        select: 'content messageType senderId attachments isDeletedForEveryone',
        populate: { path: 'senderId', select: 'fullName username' },
      });

    socketManager.emitToConversation(message.conversationId.toString(), 'message:updated', populated);
    res.json({ success: true, message: populated });
  } catch (error) {
    next(error);
  }
}
