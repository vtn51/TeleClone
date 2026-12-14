import { NextFunction, Response } from 'express';
import { CallLog } from '../models/CallLog';
import { AuthenticatedRequest } from '../types';
import { ApiError } from '../utils/ApiError';

export async function listCalls(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const calls = await CallLog.find({
      $or: [{ callerId: userId }, { calleeId: userId }],
      deletedFor: { $ne: userId },
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .populate('callerId', 'fullName username profilePicture isOnline lastSeen')
      .populate('calleeId', 'fullName username profilePicture isOnline lastSeen');

    res.json({ success: true, calls });
  } catch (error) {
    next(error);
  }
}

export async function deleteCallLog(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const call = await CallLog.findOne({
      _id: req.params.id,
      $or: [{ callerId: userId }, { calleeId: userId }],
    });

    if (!call) {
      throw new ApiError(404, 'Call log entry not found.');
    }

    await CallLog.findByIdAndUpdate(call._id, {
      $addToSet: { deletedFor: userId },
    });

    res.json({ success: true });
  } catch (error) {
    next(error);
  }
}
