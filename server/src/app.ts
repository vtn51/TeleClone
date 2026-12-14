import express from 'express';
import fs from 'fs';
import path from 'path';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { env } from './config/env';
import { StoredFile } from './models/StoredFile';
import { sanitizeMongoInput } from './middleware/sanitize.middleware';
import { errorHandler, notFoundHandler } from './middleware/error.middleware';
import authRoutes from './routes/auth.routes';
import userRoutes from './routes/user.routes';
import conversationRoutes from './routes/conversation.routes';
import messageRoutes from './routes/message.routes';
import searchRoutes from './routes/search.routes';
import notificationRoutes from './routes/notification.routes';
import callRoutes from './routes/call.routes';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: false,
    })
  );

  const allowedOrigins = env.clientUrl.split(',').map((s) => s.trim());
  app.use(
    cors({
      origin: allowedOrigins.includes('*') ? true : allowedOrigins,
      credentials: true,
    })
  );

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 600,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.use('/api', apiLimiter);
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(sanitizeMongoInput);

  const uploadPath = path.isAbsolute(env.uploadDir)
    ? env.uploadDir
    : path.resolve(__dirname, '../', env.uploadDir);
  app.use('/uploads', express.static(uploadPath));
  app.get('/uploads/*', async (req, res, next) => {
    try {
      const key = req.path.replace(/^\/uploads\//, '');
      if (!key || key.includes('..')) {
        next();
        return;
      }
      const doc = await StoredFile.findOne({ key });
      if (!doc) {
        next();
        return;
      }
      res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(doc.data);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      success: true,
      status: 'ok',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/conversations', conversationRoutes);
  app.use('/api/messages', messageRoutes);
  app.use('/api/search', searchRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/calls', callRoutes);

  const clientDistPath = path.resolve(__dirname, '../../client/dist');
  if ((process.env.SERVE_CLIENT === 'true' || env.nodeEnv === 'production') && fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath));
    app.get('*', (req, res, next) => {
      if (
        req.path.startsWith('/api') ||
        req.path.startsWith('/uploads') ||
        req.path.startsWith('/socket.io')
      ) {
        next();
        return;
      }
      res.sendFile(path.join(clientDistPath, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
