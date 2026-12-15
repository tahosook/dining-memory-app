export function sanitizeUriForLog(uri?: string): string | undefined {
  if (!uri || typeof uri !== 'string' || uri.trim() === '') {
    return undefined;
  }

  const trimmed = uri.trim();
  if (trimmed.startsWith('content://')) {
    // Content URIs like content://media/external/images/media/1234 don't contain personal paths
    return trimmed;
  }

  // For file:// or absolute paths, mask the user/app container structure and keep only filename
  const slashIndex = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (slashIndex >= 0 && slashIndex < trimmed.length - 1) {
    const filename = trimmed.slice(slashIndex + 1);
    if (trimmed.startsWith('file://')) {
      return `file://.../${filename}`;
    }
    return `[MASKED_PATH]/${filename}`;
  }

  return 'file://...';
}

const SECRET_MASK = '[MASKED_SECRET]';

function maskSecretsInText(text: string): string {
  return text
    .replace(
      /([?&](?:key|api_?key)=)(?:\[MASKED_SECRET\]|[^&\s'"<>,;()[\]{}]+)/gi,
      `$1${SECRET_MASK}`
    )
    .replace(
      /((?:x-goog-api-key|api_?key|access_token)\s*[:=]\s*["']?)(?:\[MASKED_SECRET\]|[^\s"',;}\]]+)/gi,
      `$1${SECRET_MASK}`
    )
    .replace(/(Bearer\s+)(?:\[MASKED_SECRET\]|[A-Za-z0-9._~+/-]+=*)/gi, `$1${SECRET_MASK}`)
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, SECRET_MASK);
}

/**
 * Sanitizes embedded URIs, absolute paths, and API secrets within a text string (e.g. Error message or stack trace).
 */
export function sanitizeTextForLog(text: string): string {
  if (!text || typeof text !== 'string') {
    return text;
  }

  // 0. Mask API keys and authorization tokens before path/URI pattern passes
  let result = maskSecretsInText(text);

  // 1. Mask file:// URIs (e.g. file:///data/user/0/app/files/photo.jpg -> file://.../photo.jpg)
  result = result.replace(/file:\/\/[^\s'"<>,;()[\]{}]+/g, match => {
    return sanitizeUriForLog(match) ?? match;
  });

  // 2. Mask Windows absolute paths (e.g. C:\Users\app\file.txt -> [MASKED_PATH]/file.txt)
  result = result.replace(
    /(^|[[\]\s'"<>,;(`{}=])([A-Za-z]:\\[^\s'"<>,;()[\]{}]+)/g,
    (_match, prefix, pathStr) => {
      return prefix + (sanitizeUriForLog(pathStr) ?? pathStr);
    }
  );

  // 3. Mask Unix absolute paths with at least 2 segments (e.g. /data/user/0/com.app/photos/meal.jpg -> [MASKED_PATH]/meal.jpg)
  // or stack traces like (/Users/dev/app/src/index.ts:10:5)
  result = result.replace(
    /(^|[[\]\s'"<>,;(`{}=:])(\/(?:[A-Za-z0-9_.\-~@]+\/)+[A-Za-z0-9_.\-~@]+(?::\d+(?::\d+)?)?)/g,
    (_match, prefix, pathStr) => {
      const slashIdx = Math.max(pathStr.lastIndexOf('/'), pathStr.lastIndexOf('\\'));
      const filename =
        slashIdx >= 0 && slashIdx < pathStr.length - 1 ? pathStr.slice(slashIdx + 1) : '';
      const masked = filename ? `[MASKED_PATH]/${filename}` : '[MASKED_PATH]';
      return prefix + masked;
    }
  );

  return result;
}

/**
 * Sanitizes, normalizes whitespace to single spaces, masks an optional API secret,
 * and optionally truncates text to `maxLength` for single-line logs/error summaries.
 */
export function sanitizeSingleLineTextForLog(
  rawText: string | null | undefined,
  options: { maxLength?: number; secretToMask?: string } = {}
): string {
  if (typeof rawText !== 'string' || !rawText) {
    return '';
  }

  let text = rawText;
  const trimmedSecret = typeof options.secretToMask === 'string' ? options.secretToMask.trim() : '';
  if (trimmedSecret.length >= 4) {
    text = text.split(trimmedSecret).join(SECRET_MASK);
  }

  const normalized = sanitizeTextForLog(text).replace(/\s+/g, ' ').trim();
  const maxLength = options.maxLength;
  if (
    !normalized ||
    typeof maxLength !== 'number' ||
    maxLength <= 0 ||
    normalized.length <= maxLength
  ) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 1)}…`;
}

/**
 * Checks if a given key is likely to contain a URI or file path based on its name.
 */
function isUriKey(key: string): boolean {
  const lowerKey = key.toLowerCase();
  return lowerKey.includes('uri') || lowerKey.includes('path') || lowerKey.includes('url');
}

function isSecretKey(key: string): boolean {
  const lowerKey = key.toLowerCase();
  return (
    lowerKey.includes('apikey') ||
    lowerKey.includes('api_key') ||
    lowerKey.includes('api-key') ||
    lowerKey === 'authorization' ||
    lowerKey.includes('secret') ||
    lowerKey.includes('password') ||
    lowerKey.includes('token') ||
    lowerKey.includes('credential')
  );
}

function sanitizeStringProperty(key: string, value: string): string {
  if (isSecretKey(key)) {
    return value ? SECRET_MASK : '';
  }
  if (isUriKey(key)) {
    return sanitizeUriForLog(value) ?? '';
  }
  return sanitizeTextForLog(value);
}

/**
 * Recursively sanitizes any URI/path strings within an object.
 */
export function sanitizeLogObject<T>(obj: T): T {
  if (obj === null || obj === undefined) {
    return obj;
  }

  if (typeof obj === 'string') {
    return sanitizeTextForLog(obj) as unknown as T;
  }

  if (Array.isArray(obj)) {
    return obj.map(item => sanitizeLogObject(item)) as unknown as T;
  }

  if (obj instanceof Error) {
    const sanitizedError = new Error(sanitizeTextForLog(obj.message));
    sanitizedError.name = obj.name;
    if (obj.stack) {
      sanitizedError.stack = sanitizeTextForLog(obj.stack);
    }
    const target = sanitizedError as unknown as Record<string, unknown>;
    // Copy any custom properties the error might have
    for (const [key, value] of Object.entries(obj)) {
      if (key === 'name' || key === 'message' || key === 'stack') {
        continue;
      }
      if (typeof value === 'string') {
        target[key] = sanitizeStringProperty(key, value);
      } else if (typeof value === 'object' && value !== null) {
        target[key] = sanitizeLogObject(value);
      } else {
        target[key] = value;
      }
    }
    return sanitizedError as unknown as T;
  }

  if (typeof obj === 'object') {
    const sanitized: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      if (typeof value === 'string') {
        sanitized[key] = sanitizeStringProperty(key, value);
      } else if (typeof value === 'object' && value !== null) {
        sanitized[key] = sanitizeLogObject(value);
      } else {
        sanitized[key] = value;
      }
    }
    return sanitized as unknown as T;
  }

  return obj;
}
