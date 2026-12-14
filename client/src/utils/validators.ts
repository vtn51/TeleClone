import { z } from 'zod';

export const PHONE_REGEX = /^\d{10}$/;
export const EMAIL_REGEX =
  /^[a-zA-Z0-9](?:[a-zA-Z0-9._%+-]*[a-zA-Z0-9])?@[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}$/;

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Please enter a valid email address')
  .refine((val) => !val.includes('..') && EMAIL_REGEX.test(val), {
    message: 'Please enter a valid email address',
  });

export const phoneNumberSchema = z
  .string()
  .trim()
  .regex(PHONE_REGEX, 'Phone number must be exactly 10 digits');
