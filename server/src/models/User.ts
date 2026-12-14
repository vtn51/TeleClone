import mongoose, { Document, Schema, Types } from 'mongoose';
import { EMAIL_REGEX, PHONE_REGEX } from '../utils/validators';

export interface IPrivacySettings {
  showLastSeen: 'everyone' | 'contacts' | 'nobody';
  showProfilePhoto: 'everyone' | 'contacts' | 'nobody';
  showPhoneNumber: 'everyone' | 'contacts' | 'nobody';
}

export interface INotificationSettings {
  sound: boolean;
  desktop: boolean;
  preview: boolean;
}

export interface IUser extends Document {
  _id: Types.ObjectId;
  fullName: string;
  username: string;
  email: string;
  phoneNumber: string;
  passwordHash: string;
  profilePicture: string;
  bio: string;
  isOnline: boolean;
  lastSeen: Date;
  contacts: Types.ObjectId[];
  privacySettings: IPrivacySettings;
  notificationSettings: INotificationSettings;
  themePreference: 'light' | 'dark' | 'system';
  resetPasswordTokenHash?: string;
  resetPasswordExpiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    fullName: {
      type: String,
      required: [true, 'Full name is required'],
      trim: true,
      minlength: [2, 'Full name must be at least 2 characters'],
      maxlength: [80, 'Full name cannot exceed 80 characters'],
    },
    username: {
      type: String,
      required: [true, 'Username is required'],
      unique: true,
      lowercase: true,
      trim: true,
      minlength: [3, 'Username must be at least 3 characters'],
      maxlength: [32, 'Username cannot exceed 32 characters'],
      match: [/^[a-zA-Z0-9_]+$/, 'Username can only contain letters, numbers, and underscores'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [EMAIL_REGEX, 'Please provide a valid email address'],
      validate: {
        validator: (v: string) => !v.includes('..'),
        message: 'Please provide a valid email address',
      },
    },
    phoneNumber: {
      type: String,
      required: [true, 'Phone number is required'],
      trim: true,
      minlength: [10, 'Phone number must be exactly 10 digits'],
      maxlength: [10, 'Phone number must be exactly 10 digits'],
      match: [PHONE_REGEX, 'Phone number must be exactly 10 digits'],
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    profilePicture: {
      type: String,
      default: '',
    },
    bio: {
      type: String,
      default: '',
      maxlength: [250, 'Bio cannot exceed 250 characters'],
      trim: true,
    },
    isOnline: {
      type: Boolean,
      default: false,
    },
    lastSeen: {
      type: Date,
      default: Date.now,
    },
    contacts: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    privacySettings: {
      showLastSeen: {
        type: String,
        enum: ['everyone', 'contacts', 'nobody'],
        default: 'everyone',
      },
      showProfilePhoto: {
        type: String,
        enum: ['everyone', 'contacts', 'nobody'],
        default: 'everyone',
      },
      showPhoneNumber: {
        type: String,
        enum: ['everyone', 'contacts', 'nobody'],
        default: 'contacts',
      },
    },
    notificationSettings: {
      sound: { type: Boolean, default: true },
      desktop: { type: Boolean, default: true },
      preview: { type: Boolean, default: true },
    },
    themePreference: {
      type: String,
      enum: ['light', 'dark', 'system'],
      default: 'light',
    },
    resetPasswordTokenHash: {
      type: String,
      select: false,
    },
    resetPasswordExpiresAt: {
      type: Date,
      select: false,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret.passwordHash;
        delete ret.resetPasswordTokenHash;
        delete ret.resetPasswordExpiresAt;
        delete ret.__v;
        return ret;
      },
    },
  }
);

userSchema.index({ fullName: 'text', username: 'text', email: 'text' });
userSchema.index({ phoneNumber: 1 });
userSchema.index({ isOnline: 1, lastSeen: -1 });

export const User = mongoose.model<IUser>('User', userSchema);
