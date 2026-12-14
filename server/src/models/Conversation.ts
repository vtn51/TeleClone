import mongoose, { Document, Schema, Types } from 'mongoose';
import { ConversationType } from '../types';

export interface IConversation extends Document {
  _id: Types.ObjectId;
  type: ConversationType;
  participants: Types.ObjectId[];
  groupName?: string;
  groupDescription?: string;
  groupImage?: string;
  admins: Types.ObjectId[];
  createdBy: Types.ObjectId;
  lastMessage?: Types.ObjectId;
  pinnedMessage?: Types.ObjectId;
  lastMessageAt: Date;
  pinnedBy: Types.ObjectId[];
  archivedBy: Types.ObjectId[];
  mutedBy: Types.ObjectId[];
  deletedBy: Types.ObjectId[];
  unreadCounts: Map<string, number>;
  createdAt: Date;
  updatedAt: Date;
}

const conversationSchema = new Schema<IConversation>(
  {
    type: {
      type: String,
      enum: ['private', 'group', 'saved'],
      required: true,
      default: 'private',
    },
    participants: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true,
      },
    ],
    groupName: {
      type: String,
      trim: true,
      maxlength: [100, 'Group name cannot exceed 100 characters'],
    },
    groupDescription: {
      type: String,
      trim: true,
      maxlength: [500, 'Group description cannot exceed 500 characters'],
      default: '',
    },
    groupImage: {
      type: String,
      default: '',
    },
    admins: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    lastMessage: {
      type: Schema.Types.ObjectId,
      ref: 'Message',
    },
    pinnedMessage: {
      type: Schema.Types.ObjectId,
      ref: 'Message',
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
    },
    pinnedBy: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    archivedBy: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    mutedBy: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    deletedBy: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    unreadCounts: {
      type: Map,
      of: Number,
      default: {},
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        if (ret.unreadCounts instanceof Map) {
          ret.unreadCounts = Object.fromEntries(ret.unreadCounts);
        }
        delete ret.__v;
        return ret;
      },
    },
  }
);

conversationSchema.index({ participants: 1, lastMessageAt: -1 });
conversationSchema.index({ type: 1, participants: 1 });
conversationSchema.index({ groupName: 'text', groupDescription: 'text' });

export const Conversation = mongoose.model<IConversation>('Conversation', conversationSchema);
