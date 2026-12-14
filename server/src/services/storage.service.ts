import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { env } from '../config/env';
import { StoredFile } from '../models/StoredFile';
import { AttachmentMetadata, StorageProviderType } from '../types';

export interface StoredFileInput {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
  size: number;
  folder: 'avatars' | 'groups' | 'attachments' | 'voice';
  duration?: number;
}

export interface IStorageProvider {
  readonly name: StorageProviderType;
  saveFile(file: StoredFileInput): Promise<AttachmentMetadata>;
  deleteFile(filenameOrKey: string): Promise<void>;
}

function sanitizeFilename(name: string): string {
  const ext = path.extname(name).toLowerCase().replace(/[^a-z0-9.]/g, '');
  const base = path
    .basename(name, path.extname(name))
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 40);
  const unique = crypto.randomUUID().slice(0, 8);
  return `${Date.now()}-${unique}-${base || 'file'}${ext}`;
}

export class LocalStorageProvider implements IStorageProvider {
  readonly name: StorageProviderType = 'local';
  private baseDir: string;

  constructor(uploadDir: string) {
    this.baseDir = path.isAbsolute(uploadDir)
      ? uploadDir
      : path.resolve(__dirname, '../../', uploadDir);
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  async saveFile(file: StoredFileInput): Promise<AttachmentMetadata> {
    const folderDir = path.join(this.baseDir, file.folder);
    fs.mkdirSync(folderDir, { recursive: true });

    const filename = sanitizeFilename(file.originalName);
    const fullPath = path.join(folderDir, filename);
    await fs.promises.writeFile(fullPath, file.buffer);

    const key = `${file.folder}/${filename}`;
    if (file.size <= 12 * 1024 * 1024) {
      await StoredFile.findOneAndUpdate(
        { key },
        { key, mimeType: file.mimeType, size: file.size, data: file.buffer },
        { upsert: true, new: true }
      ).catch(() => undefined);
    }

    return {
      url: `/uploads/${key}`,
      filename: key,
      originalName: file.originalName,
      mimeType: file.mimeType,
      size: file.size,
      duration: file.duration,
      storageProvider: 'local',
    };
  }

  async deleteFile(filenameOrKey: string): Promise<void> {
    const safeRelative = filenameOrKey.replace(/^\/?uploads\//, '');
    const targetPath = path.resolve(this.baseDir, safeRelative);
    if (!targetPath.startsWith(this.baseDir)) {
      return;
    }
    try {
      await fs.promises.unlink(targetPath);
    } catch {
      // Ignore if file already missing
    }
    await StoredFile.deleteOne({ key: safeRelative }).catch(() => undefined);
  }
}

/**
 * Cloud provider adapter stubs ready for Cloudinary / AWS S3 SDK integration.
 * Set STORAGE_PROVIDER=cloudinary or STORAGE_PROVIDER=s3 and supply credentials in .env.
 */
export class CloudinaryStorageProvider implements IStorageProvider {
  readonly name: StorageProviderType = 'cloudinary';

  async saveFile(_file: StoredFileInput): Promise<AttachmentMetadata> {
    if (!env.cloudinary.cloudName || !env.cloudinary.apiKey || !env.cloudinary.apiSecret) {
      throw new Error('Cloudinary credentials are not configured in environment variables.');
    }
    throw new Error('Install cloudinary SDK and implement upload_stream in CloudinaryStorageProvider.');
  }

  async deleteFile(_filenameOrKey: string): Promise<void> {
    // Implement cloudinary.uploader.destroy(...)
  }
}

export class S3StorageProvider implements IStorageProvider {
  readonly name: StorageProviderType = 's3';

  async saveFile(_file: StoredFileInput): Promise<AttachmentMetadata> {
    if (!env.aws.bucket || !env.aws.region) {
      throw new Error('AWS S3 configuration is missing in environment variables.');
    }
    throw new Error('Install @aws-sdk/client-s3 and implement PutObjectCommand in S3StorageProvider.');
  }

  async deleteFile(_filenameOrKey: string): Promise<void> {
    // Implement DeleteObjectCommand(...)
  }
}

function createStorageProvider(): IStorageProvider {
  switch (env.storageProvider) {
    case 'cloudinary':
      return new CloudinaryStorageProvider();
    case 's3':
      return new S3StorageProvider();
    case 'local':
    default:
      return new LocalStorageProvider(env.uploadDir);
  }
}

export const storageService: IStorageProvider = createStorageProvider();
