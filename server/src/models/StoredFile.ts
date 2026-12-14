import mongoose, { Document, Schema } from 'mongoose';

export interface IStoredFile extends Document {
  key: string;
  mimeType: string;
  size: number;
  data: Buffer;
  createdAt: Date;
}

const storedFileSchema = new Schema<IStoredFile>(
  {
    key: { type: String, required: true, unique: true, index: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    data: { type: Buffer, required: true },
  },
  { timestamps: true }
);

export const StoredFile = mongoose.model<IStoredFile>('StoredFile', storedFileSchema);
