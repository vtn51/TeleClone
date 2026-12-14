import mongoose, { Document, Schema, Types } from 'mongoose';
import { AttachmentMetadata, CallMetadata, MessageStatus, MessageType, PollData } from '../types';

export interface IReaction {
  emoji: string;
  userIds: Types.ObjectId[];
}

export interface IForwardedFrom {
  messageId?: Types.ObjectId;
  senderId?: Types.ObjectId;
  senderName: string;
}

export interface IMessage extends Document {
  _id: Types.ObjectId;
  conversationId: Types.ObjectId;
  senderId: Types.ObjectId;
  messageType: MessageType;
  content: string;
  attachments: AttachmentMetadata[];
  replyTo?: Types.ObjectId;
  forwardedFrom?: IForwardedFrom;
  callInfo?: CallMetadata;
  poll?: PollData;
  reactions: IReaction[];
  status: MessageStatus;
  deliveredTo: Types.ObjectId[];
  readBy: Types.ObjectId[];
  deletedFor: Types.ObjectId[];
  isDeletedForEveryone: boolean;
  editedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const attachmentSchema = new Schema<AttachmentMetadata>(
  {
    url: { type: String, required: true },
    filename: { type: String, required: true },
    originalName: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    duration: { type: Number },
    storageProvider: {
      type: String,
      enum: ['local', 'cloudinary', 's3'],
      default: 'local',
    },
  },
  { _id: false }
);

const reactionSchema = new Schema<IReaction>(
  {
    emoji: { type: String, required: true },
    userIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  },
  { _id: false }
);

const messageSchema = new Schema<IMessage>(
  {
    conversationId: {
      type: Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
    },
    senderId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    messageType: {
      type: String,
      enum: ['text', 'image', 'video', 'document', 'audio', 'voice', 'gif', 'call', 'poll'],
      default: 'text',
      required: true,
    },
    content: {
      type: String,
      default: '',
      maxlength: [8000, 'Message cannot exceed 8000 characters'],
    },
    attachments: {
      type: [attachmentSchema],
      default: [],
    },
    replyTo: {
      type: Schema.Types.ObjectId,
      ref: 'Message',
    },
    forwardedFrom: {
      messageId: { type: Schema.Types.ObjectId, ref: 'Message' },
      senderId: { type: Schema.Types.ObjectId, ref: 'User' },
      senderName: { type: String },
    },
    callInfo: {
      type: new Schema<CallMetadata>(
        {
          callType: { type: String, enum: ['voice', 'video'], required: true },
          status: {
            type: String,
            enum: ['completed', 'missed', 'declined', 'cancelled'],
            required: true,
          },
          durationSeconds: { type: Number, default: 0 },
        },
        { _id: false }
      ),
      required: false,
    },
    poll: {
      type: new Schema<PollData>(
        {
          question: { type: String, required: true, trim: true, maxlength: 300 },
          options: [
            {
              text: { type: String, required: true, trim: true, maxlength: 120 },
              votes: [{ type: Schema.Types.ObjectId, ref: 'User' }],
            },
          ],
          allowsMultipleAnswers: { type: Boolean, default: false },
          isClosed: { type: Boolean, default: false },
        },
        { _id: false }
      ),
      required: false,
    },
    reactions: {
      type: [reactionSchema],
      default: [],
    },
    status: {
      type: String,
      enum: ['sent', 'delivered', 'read'],
      default: 'sent',
    },
    deliveredTo: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    readBy: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    deletedFor: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    isDeletedForEveryone: {
      type: Boolean,
      default: false,
    },
    editedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret.__v;
        return ret;
      },
    },
  }
);

messageSchema.index({ conversationId: 1, createdAt: -1 });
messageSchema.index({ senderId: 1, createdAt: -1 });
messageSchema.index({ content: 'text' });

export const Message = mongoose.model<IMessage>('Message', messageSchema);
