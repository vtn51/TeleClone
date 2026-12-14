import { z } from 'zod';

export const PHONE_REGEX = /^\d{10}$/;
export const EMAIL_REGEX =
  /^[a-zA-Z0-9](?:[a-zA-Z0-9._%+-]*[a-zA-Z0-9])?@[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}$/;

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Please provide a valid email address')
  .refine((val) => !val.includes('..') && EMAIL_REGEX.test(val), {
    message: 'Please provide a valid email address',
  });

export const phoneNumberSchema = z
  .string()
  .trim()
  .regex(PHONE_REGEX, 'Phone number must be exactly 10 digits');

export const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(80),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, 'Username must be at least 3 characters')
    .max(32)
    .regex(/^[a-z0-9_]+$/, 'Username can only contain letters, numbers, and underscores'),
  email: emailSchema,
  phoneNumber: phoneNumberSchema,
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
});

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Email or username is required'),
  password: z.string().min(1, 'Password is required'),
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(10, 'Invalid reset token'),
  newPassword: z.string().min(6, 'Password must be at least 6 characters').max(128),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(6, 'New password must be at least 6 characters').max(128),
});

export const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(80).optional(),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(32)
    .regex(/^[a-z0-9_]+$/, 'Username can only contain letters, numbers, and underscores')
    .optional(),
  phoneNumber: phoneNumberSchema.optional(),
  bio: z.string().trim().max(250).optional(),
});

export const updateSettingsSchema = z.object({
  privacySettings: z
    .object({
      showLastSeen: z.enum(['everyone', 'contacts', 'nobody']).optional(),
      showProfilePhoto: z.enum(['everyone', 'contacts', 'nobody']).optional(),
      showPhoneNumber: z.enum(['everyone', 'contacts', 'nobody']).optional(),
    })
    .optional(),
  notificationSettings: z
    .object({
      sound: z.boolean().optional(),
      desktop: z.boolean().optional(),
      preview: z.boolean().optional(),
    })
    .optional(),
  themePreference: z.enum(['light', 'dark', 'system']).optional(),
});

export const createPrivateConversationSchema = z.object({
  recipientId: z.string().trim().min(1, 'Recipient ID is required'),
});

export const createGroupSchema = z.object({
  groupName: z.string().trim().min(1, 'Group name is required').max(100),
  groupDescription: z.string().trim().max(500).optional().default(''),
  memberIds: z.array(z.string().trim()).min(1, 'Select at least one member'),
});

export const updateGroupSchema = z.object({
  groupName: z.string().trim().min(1).max(100).optional(),
  groupDescription: z.string().trim().max(500).optional(),
});

export const addGroupMembersSchema = z.object({
  memberIds: z.array(z.string().trim()).min(1, 'Provide at least one member ID'),
});

export const sendMessageSchema = z.object({
  conversationId: z.string().trim().min(1, 'Conversation ID is required'),
  messageType: z
    .enum(['text', 'image', 'video', 'document', 'audio', 'voice', 'gif', 'poll'])
    .default('text'),
  content: z.string().max(8000).optional().default(''),
  replyTo: z.string().trim().optional().nullable(),
  attachments: z
    .array(
      z.object({
        url: z.string(),
        filename: z.string(),
        originalName: z.string(),
        mimeType: z.string(),
        size: z.number(),
        duration: z.number().optional(),
        storageProvider: z.enum(['local', 'cloudinary', 's3']).default('local'),
      })
    )
    .optional()
    .default([]),
  poll: z
    .object({
      question: z.string().trim().min(1, 'Poll question is required').max(300),
      options: z
        .array(z.string().trim().min(1, 'Option cannot be empty').max(120))
        .min(2, 'Provide at least 2 poll options')
        .max(10, 'Maximum 10 poll options allowed'),
      allowsMultipleAnswers: z.boolean().optional().default(false),
    })
    .optional(),
});

export const votePollSchema = z.object({
  optionIndexes: z.array(z.number().int().min(0).max(9)).max(10),
});

export const pinMessageSchema = z.object({
  messageId: z.string().trim().nullable(),
});

export const editMessageSchema = z.object({
  content: z.string().trim().min(1, 'Message content cannot be empty').max(8000),
});

export const reactMessageSchema = z.object({
  emoji: z.string().trim().min(1, 'Emoji is required').max(16),
});

export const forwardMessageSchema = z.object({
  targetConversationIds: z.array(z.string().trim()).min(1, 'Select at least one conversation'),
});
