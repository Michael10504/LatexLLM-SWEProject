import { ServiceError } from './ServiceError';

/**
 * Server-side file rules (FR-01.2) shared by the HTTP file API and the
 * repository sync (push/import/restore). The client validates too; this module is authoritative.
 */
export const TEXT_EXTENSIONS = ['.tex', '.bib', '.sty'] as const;
export const BINARY_EXTENSIONS = ['.png', '.jpg', '.pdf'] as const;
export const MAX_FILES = 500;
export const MAX_PROJECT_BYTES = 100 * 1024 * 1024;
export const MAX_PATH_LENGTH = 255;

export class FileRuleError extends ServiceError {
  constructor(message: string, status = 400) { super(status, message, 'FILE_RULE'); }
}

export function extensionOf(path: string): string {
  const dot = path.lastIndexOf('.');
  return dot < 0 ? '' : path.slice(dot).toLowerCase();
}

export function isTextPath(path: string): boolean {
  return (TEXT_EXTENSIONS as readonly string[]).includes(extensionOf(path));
}

/**
 * Normalises a project-relative path and rejects anything that could escape the
 * project directory or that is not one of the six permitted file types.
 */
export function normalisePath(input: unknown): string {
  if (typeof input !== 'string') throw new FileRuleError('File path must be a string.');
  const path = input.replace(/\\/g, '/').trim();
  if (!path || path.length > MAX_PATH_LENGTH) throw new FileRuleError('File path must be 1 to 255 characters.');
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path)) throw new FileRuleError('File path must be relative to the project.');
  const segments = path.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new FileRuleError('File path must not contain empty, "." or ".." segments.');
  }
  // Control characters and characters invalid on common filesystems.
  if (/[\u0000-\u001f<>:"|?*]/.test(path)) throw new FileRuleError('File path contains invalid characters.');
  const ext = extensionOf(path);
  if (![...TEXT_EXTENSIONS, ...BINARY_EXTENSIONS].includes(ext as never)) {
    throw new FileRuleError('Unsupported file type. Allowed: .tex, .bib, .sty, .png, .jpg, .pdf.');
  }
  return path;
}

/** Encodes incoming content for storage and returns its size in bytes. */
export function encodeContent(path: string, content: unknown): { encoding: 'utf8' | 'base64'; content: string; sizeBytes: number } {
  if (typeof content !== 'string') throw new FileRuleError('File content must be a string.');
  if (isTextPath(path)) return { encoding: 'utf8', content, sizeBytes: Buffer.byteLength(content, 'utf8') };
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(content)) throw new FileRuleError('Binary file content must be base64-encoded.');
  return { encoding: 'base64', content, sizeBytes: Buffer.from(content, 'base64').byteLength };
}

export function checkProjectLimits(fileCount: number, totalBytes: number): void {
  if (fileCount > MAX_FILES) throw new FileRuleError(`A project may contain at most ${MAX_FILES} files.`, 413);
  if (totalBytes > MAX_PROJECT_BYTES) throw new FileRuleError('A project may contain at most 100 MB.', 413);
}

/**
 * FR-10.7: compilation outputs never enter the server copy. Matches LaTeX
 * auxiliary files and the PDF generated from the main file (e.g. main.pdf);
 * other PDFs (figures, papers) are ordinary project files.
 */
export function isCompileOutput(rawPath: string, mainFile: string): boolean {
  const path = rawPath.replace(/\\/g, '/').trim().toLowerCase();
  if (/\.(aux|log|fls|fdb_latexmk|synctex\.gz|out|toc|lof|lot|bbl|blg|nav|snm)$/.test(path)) return true;
  return path === `${mainFile.replace(/\.tex$/i, '')}.pdf`.toLowerCase();
}
