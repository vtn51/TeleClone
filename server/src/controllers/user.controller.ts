import { NextFunction, Response } from 'express';
import { User } from '../models/User';
import { Conversation } from '../models/Conversation';
import { AuthenticatedRequest } from '../types';
import { ApiError } from '../utils/ApiError';
import { storageService } from '../services/storage.service';
import { socketManager } from '../sockets/socketManager';

export async function searchUsers(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = String(req.query.q || '').trim();
    const filter: Record<string, unknown> = {
      _id: { $ne: req.user?.userId },
    };

    if (query) {
      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      filter.$or = [
        { fullName: regex },
        { username: regex },
        { email: regex },
        { phoneNumber: regex },
      ];
    }

    const users = await User.find(filter)
      .select('fullName username email phoneNumber profilePicture bio isOnline lastSeen privacySettings')
      .sort({ isOnline: -1, fullName: 1 })
      .limit(30);

    res.json({ success: true, users });
  } catch (error) {
    next(error);
  }
}

export async function getContacts(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = await User.findById(req.user?.userId).populate(
      'contacts',
      'fullName username email phoneNumber profilePicture bio isOnline lastSeen'
    );
    if (!user) {
      throw new ApiError(404, 'User not found.');
    }
    res.json({ success: true, contacts: user.contacts || [] });
  } catch (error) {
    next(error);
  }
}

export async function addContact(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const targetId = req.params.userId;
    if (targetId === req.user?.userId) {
      throw new ApiError(400, 'You cannot add yourself as a contact.');
    }

    const target = await User.findById(targetId).select(
      'fullName username profilePicture bio isOnline lastSeen'
    );
    if (!target) {
      throw new ApiError(404, 'User not found.');
    }

    await User.findByIdAndUpdate(req.user?.userId, {
      $addToSet: { contacts: targetId },
    });

    res.json({ success: true, contact: target });
  } catch (error) {
    next(error);
  }
}

export async function removeContact(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const targetId = req.params.userId;
    await User.findByIdAndUpdate(req.user?.userId, {
      $pull: { contacts: targetId },
    });
    res.json({ success: true, message: 'Contact removed.' });
  } catch (error) {
    next(error);
  }
}

export async function getUserProfile(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const targetId = req.params.id;
    const viewerId = req.user?.userId;

    const target = await User.findById(targetId).select(
      'fullName username email phoneNumber profilePicture bio isOnline lastSeen privacySettings contacts createdAt'
    );
    if (!target) {
      throw new ApiError(404, 'User not found.');
    }

    const isSelf = target._id.toString() === viewerId;
    const isContact = target.contacts.some((c) => c.toString() === viewerId);

    const canSee = (setting: 'everyone' | 'contacts' | 'nobody') =>
      isSelf || setting === 'everyone' || (setting === 'contacts' && isContact);

    const commonGroups = isSelf
      ? []
      : await Conversation.find({
          type: 'group',
          participants: { $all: [viewerId, targetId] },
        }).select('groupName groupImage participants');

    const viewer = await User.findById(viewerId).select('contacts');
    const isInMyContacts = viewer?.contacts.some((c) => c.toString() === targetId) || false;

    res.json({
      success: true,
      user: {
        _id: target._id,
        fullName: target.fullName,
        username: target.username,
        email: isSelf ? target.email : undefined,
        phoneNumber: canSee(target.privacySettings.showPhoneNumber) ? target.phoneNumber : undefined,
        profilePicture: canSee(target.privacySettings.showProfilePhoto) ? target.profilePicture : '',
        bio: target.bio,
        isOnline: canSee(target.privacySettings.showLastSeen) ? target.isOnline : false,
        lastSeen: canSee(target.privacySettings.showLastSeen) ? target.lastSeen : null,
        createdAt: target.createdAt,
      },
      isContact: isInMyContacts,
      commonGroups,
    });
  } catch (error) {
    next(error);
  }
}

export async function updateProfile(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.userId;
    const updates = req.body as {
      fullName?: string;
      username?: string;
      phoneNumber?: string;
      bio?: string;
    };

    if (updates.username) {
      const taken = await User.findOne({
        username: updates.username.toLowerCase(),
        _id: { $ne: userId },
      });
      if (taken) {
        throw new ApiError(409, 'This username is already taken.');
      }
    }

    const user = await User.findByIdAndUpdate(
      userId,
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!user) {
      throw new ApiError(404, 'User not found.');
    }

    socketManager.getIO()?.emit('user:updated', {
      userId: user._id.toString(),
      fullName: user.fullName,
      username: user.username,
      bio: user.bio,
      profilePicture:
        user.privacySettings?.showProfilePhoto === 'nobody' ? '' : user.profilePicture,
    });

    res.json({ success: true, user });
  } catch (error) {
    next(error);
  }
}

export async function uploadAvatar(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.file) {
      throw new ApiError(400, 'Please select an image file to upload.');
    }

    const user = await User.findById(req.user?.userId);
    if (!user) {
      throw new ApiError(404, 'User not found.');
    }

    if (user.profilePicture && user.profilePicture.startsWith('/uploads/')) {
      await storageService.deleteFile(user.profilePicture);
    }

    const saved = await storageService.saveFile({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      folder: 'avatars',
    });

    user.profilePicture = saved.url;
    await user.save();

    socketManager.getIO()?.emit('user:updated', {
      userId: user._id.toString(),
      fullName: user.fullName,
      username: user.username,
      bio: user.bio,
      profilePicture:
        user.privacySettings?.showProfilePhoto === 'nobody' ? '' : user.profilePicture,
    });

    res.json({ success: true, profilePicture: saved.url, user });
  } catch (error) {
    next(error);
  }
}

export async function updateSettings(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = await User.findById(req.user?.userId);
    if (!user) {
      throw new ApiError(404, 'User not found.');
    }

    const { privacySettings, notificationSettings, themePreference } = req.body as {
      privacySettings?: Partial<typeof user.privacySettings>;
      notificationSettings?: Partial<typeof user.notificationSettings>;
      themePreference?: 'light' | 'dark' | 'system';
    };

    if (privacySettings) {
      user.privacySettings = { ...user.privacySettings, ...privacySettings };
    }
    if (notificationSettings) {
      user.notificationSettings = { ...user.notificationSettings, ...notificationSettings };
    }
    if (themePreference) {
      user.themePreference = themePreference;
    }

    await user.save();

    socketManager.getIO()?.emit('user:updated', {
      userId: user._id.toString(),
      fullName: user.fullName,
      username: user.username,
      bio: user.bio,
      profilePicture:
        user.privacySettings?.showProfilePhoto === 'nobody' ? '' : user.profilePicture,
    });

    res.json({ success: true, user });
  } catch (error) {
    next(error);
  }
}
