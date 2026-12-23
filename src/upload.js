'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ALLOWED_MIME_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

function detectImageExtension(buf) {
  if (!buf || buf.length < 12) return null;
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  // PNG
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return '.png';
  }
  // GIF
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38
  ) {
    return '.gif';
  }
  // WEBP (RIFF....WEBP)
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return '.webp';
  }
  return null;
}

function saveImageBuffer(uploadsDir, buffer, declaredMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Empty image payload');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('Image exceeds 5 MB limit');
  }
  const detectedExt = detectImageExtension(buffer);
  const declaredExt = declaredMime ? ALLOWED_MIME_EXT[declaredMime.toLowerCase()] : null;
  const ext = detectedExt || null;
  if (!ext) {
    throw new Error('Unsupported or invalid image file. Use JPG, PNG, WEBP, or GIF.');
  }
  if (declaredExt && declaredExt !== ext && !(declaredExt === '.jpg' && ext === '.jpg')) {
    // Allow minor mismatch only if magic bytes are valid image
  }
  fs.mkdirSync(uploadsDir, { recursive: true });
  const filename = `img-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  const fullPath = path.join(uploadsDir, filename);
  fs.writeFileSync(fullPath, buffer);
  return `/uploads/${filename}`;
}

function saveBase64DataUrl(uploadsDir, dataUrl) {
  if (typeof dataUrl !== 'string') throw new Error('Invalid image data');
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) throw new Error('Invalid base64 image format');
  const mime = match[1].toLowerCase();
  const base64 = match[2];
  const buf = Buffer.from(base64, 'base64');
  return saveImageBuffer(uploadsDir, buf, mime);
}

function parseMultipartSingleFile(rawBody, contentType) {
  const boundaryMatch = contentType && contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!boundaryMatch) {
    throw new Error('Missing multipart boundary');
  }
  const boundary = `--${boundaryMatch[1] || boundaryMatch[2]}`;
  const boundaryBuf = Buffer.from(boundary);
  const parts = [];
  let pos = rawBody.indexOf(boundaryBuf);
  while (pos !== -1) {
    pos += boundaryBuf.length;
    if (rawBody.slice(pos, pos + 2).toString() === '--') break;
    if (rawBody.slice(pos, pos + 2).toString() === '\r\n') pos += 2;
    const nextPos = rawBody.indexOf(boundaryBuf, pos);
    if (nextPos === -1) break;
    let partEnd = nextPos;
    if (rawBody[partEnd - 2] === 0x0d && rawBody[partEnd - 1] === 0x0a) partEnd -= 2;
    parts.push(rawBody.slice(pos, partEnd));
    pos = nextPos;
  }

  for (const part of parts) {
    const headerEnd = part.indexOf(Buffer.from('\r\n\r\n'));
    if (headerEnd === -1) continue;
    const headerText = part.slice(0, headerEnd).toString('utf8');
    const body = part.slice(headerEnd + 4);
    if (/filename="/i.test(headerText)) {
      const mimeMatch = headerText.match(/Content-Type:\s*([^\r\n]+)/i);
      const mime = mimeMatch ? mimeMatch[1].trim() : '';
      return { buffer: body, mime };
    }
  }
  throw new Error('No file found in upload');
}

module.exports = {
  MAX_UPLOAD_BYTES,
  saveImageBuffer,
  saveBase64DataUrl,
  parseMultipartSingleFile,
};
