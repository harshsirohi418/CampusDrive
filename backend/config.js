export const config = {
  QUOTA_BYTES: 15 * 1024 * 1024,
  SHARE_EXPIRY_MINUTES: 10,
  MAX_VERSIONS: 3,
  BUCKET: 'campusdrive',
  ALLOWED_TYPES: {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
}