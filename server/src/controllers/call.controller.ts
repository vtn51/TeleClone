import { NextFunction, Response } from 'express';
import { CallLog } from '../models/CallLog';
import { AuthenticatedRequest } from '../types';
import { ApiError } from '../utils/ApiError';

const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export async function getIceServers(
  _req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const servers: Array<Record<string, unknown>> = [...DEFAULT_ICE_SERVERS];

    if (process.env.ICE_SERVERS_JSON) {
      try {
        const parsed = JSON.parse(process.env.ICE_SERVERS_JSON);
        if (Array.isArray(parsed)) {
          servers.push(...parsed);
        }
      } catch {
        // Ignore malformed ICE_SERVERS_JSON
      }
    }

    if (process.env.TURN_URL && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
      servers.push({
        urls: process.env.TURN_URL.split(',').map((s) => s.trim()),
        username: process.env.TURN_USERNAME,
        credential: process.env.TURN_CREDENTIAL,
      });
    }

    if (process.env.METERED_DOMAIN && process.env.METERED_API_KEY) {
      try {
        const resp = await fetch(
          `https://${process.env.METERED_DOMAIN}/api/v1/turn/credentials?apiKey=${encodeURIComponent(
            process.env.METERED_API_KEY
          )}`
        );
        if (resp.ok) {
          const meteredServers = await resp.json();
          if (Array.isArray(meteredServers)) {
            servers.push(...meteredServers);
          }
        }
      } catch {
        // Fallback to STUN servers if Metered API unreachable
      }
    }

    res.json({ success: true, iceServers: servers });
  } catch (error) {
    next(error);
  }
}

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
