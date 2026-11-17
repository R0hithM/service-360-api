import { Request, Response, Router } from 'express';
import fs from 'fs';
import path from 'path';

const router = Router();
const UPLOAD_DIR = path.resolve(process.cwd(), 'public', 'uploads');

// Ensure upload directory exists
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

/**
 * POST /api/uploads
 * Accepts base64 DataURL or raw file buffer and persists it to public/uploads
 */
router.post('/', async (req: Request, res: Response) => {
  try {
    const { file, filename, dataUrl } = req.body;
    const rawData = file || dataUrl;

    if (!rawData || typeof rawData !== 'string') {
      res.status(400).json({ success: false, message: 'Valid file data (base64 string or data URL) is required' });
      return;
    }

    let fileBuffer: Buffer;
    let extension = 'png';

    // Parse data URL scheme: data:image/jpeg;base64,...
    const matches = rawData.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
    if (matches && matches.length === 3) {
      const mimeType = matches[1];
      const base64Data = matches[2];
      fileBuffer = Buffer.from(base64Data, 'base64');
      if (mimeType.includes('jpeg') || mimeType.includes('jpg')) extension = 'jpg';
      else if (mimeType.includes('png')) extension = 'png';
      else if (mimeType.includes('webp')) extension = 'webp';
      else if (mimeType.includes('pdf')) extension = 'pdf';
    } else {
      fileBuffer = Buffer.from(rawData, 'base64');
    }

    const cleanBaseName = filename
      ? path.parse(filename).name.replace(/[^a-zA-Z0-9-_]/g, '_')
      : 'exchange';
    const targetFilename = `${cleanBaseName}_${Date.now()}.${extension}`;
    const targetPath = path.join(UPLOAD_DIR, targetFilename);

    await fs.promises.writeFile(targetPath, fileBuffer);

    const publicUrl = `/uploads/${targetFilename}`;

    res.status(201).json({
      success: true,
      url: publicUrl,
      filename: targetFilename,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

export default router;
