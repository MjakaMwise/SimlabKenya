import { Request, Response, NextFunction } from 'express';

export const errorHandler = (
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
) => {
  // Upload limits (multer) and oversized bodies are the client's problem, not a server error.
  if (err.name === 'MulterError') return res.status(err.message.includes('large') ? 413 : 400).json({ error: `Upload rejected: ${err.message}` });
  const status = (err as { status?: number }).status;
  if (status && status >= 400 && status < 500) return res.status(status).json({ error: err.message });
  console.error('[Error]', err.stack ?? err.message);
  res.status(500).json({
    error: 'Internal server error',
    ...(process.env.NODE_ENV !== 'production' && { details: err.message }),
  });
};
