import mongoose, { Document, Schema, Types } from 'mongoose';

export interface ICallLog extends Document {
  _id: Types.ObjectId;
  callId: string;
  conversationId: Types.ObjectId;
  callerId: Types.ObjectId;
  calleeId: Types.ObjectId;
  callType: 'voice' | 'video';
  status: 'completed' | 'missed' | 'declined' | 'cancelled';
  durationSeconds: number;
  deletedFor: Types.ObjectId[];
  startedAt: Date;
  endedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const callLogSchema = new Schema<ICallLog>(
  {
    callId: { type: String, required: true, index: true },
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    callerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    calleeId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    callType: { type: String, enum: ['voice', 'video'], required: true },
    status: {
      type: String,
      enum: ['completed', 'missed', 'declined', 'cancelled'],
      required: true,
    },
    durationSeconds: { type: Number, default: 0 },
    deletedFor: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    startedAt: { type: Date, default: Date.now },
    endedAt: { type: Date, default: Date.now },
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

callLogSchema.index({ callerId: 1, createdAt: -1 });
callLogSchema.index({ calleeId: 1, createdAt: -1 });

export const CallLog = mongoose.model<ICallLog>('CallLog', callLogSchema);
