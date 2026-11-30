export const MAX_RESUME_UPLOAD_BYTES = 10_000_000;
export const PDF_MIME_TYPES = new Set(['application/pdf', 'application/x-pdf', 'application/acrobat']);

export function validateResumeUpload(file) {
  const fileName = String(file?.name ?? '').toLowerCase();
  const mimeType = String(file?.type ?? '').toLowerCase().trim();
  if (!PDF_MIME_TYPES.has(mimeType) && !fileName.endsWith('.pdf')) {
    throw new Error('仅支持 PDF 简历上传，请重新选择 .pdf 文件。');
  }
  if (Number(file?.size ?? 0) === 0) {
    throw new Error('上传的 PDF 为空，请重新导出后再试。');
  }
  if (Number(file?.size ?? 0) > MAX_RESUME_UPLOAD_BYTES) {
    throw new Error('PDF 文件过大，当前上传上限为 10MB。');
  }
}
