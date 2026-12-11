import ImageResizer from '@bam.tech/react-native-image-resizer';
import { deleteAsync, readAsStringAsync } from 'expo-file-system/legacy';
import {
  classifyWithGeminiFlashLite,
  prepareGeminiPhotoBase64,
} from '../src/ai/mealInputAssist/geminiFlashLiteProvider';
import {
  GEMINI_FLASH_LITE_MODEL_ID,
  GEMINI_FLASH_LITE_SOURCE_ID,
  GEMINI_IMAGE_MAX_DIMENSION,
  GEMINI_IMAGE_QUALITY_PERCENT,
} from '../src/ai/mealInputAssist/geminiConfig';

jest.mock('@bam.tech/react-native-image-resizer', () => ({
  __esModule: true,
  default: {
    createResizedImage: jest.fn(),
  },
}));

jest.mock('expo-file-system/legacy', () => ({
  EncodingType: {
    Base64: 'base64',
    UTF8: 'utf8',
  },
  readAsStringAsync: jest.fn(),
  deleteAsync: jest.fn().mockResolvedValue(undefined),
}));

describe('geminiFlashLiteProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (ImageResizer.createResizedImage as jest.Mock).mockResolvedValue({
      uri: 'file:///cache/gemini-resized.jpg',
    });
    (readAsStringAsync as jest.Mock).mockResolvedValue('base64-jpeg-payload');
    (deleteAsync as jest.Mock).mockResolvedValue(undefined);
  });

  describe('prepareGeminiPhotoBase64', () => {
    it('strips EXIF metadata (keepMeta=false) and deletes temporary resized photo after reading', async () => {
      const base64 = await prepareGeminiPhotoBase64('file:///photos/original-meal.jpg');

      expect(base64).toBe('base64-jpeg-payload');
      expect(ImageResizer.createResizedImage).toHaveBeenCalledWith(
        'file:///photos/original-meal.jpg',
        GEMINI_IMAGE_MAX_DIMENSION,
        GEMINI_IMAGE_MAX_DIMENSION,
        'JPEG',
        GEMINI_IMAGE_QUALITY_PERCENT,
        0,
        undefined,
        false,
        { mode: 'contain', onlyScaleDown: true }
      );
      expect(readAsStringAsync).toHaveBeenCalledWith('file:///cache/gemini-resized.jpg', {
        encoding: 'base64',
      });
      expect(deleteAsync).toHaveBeenCalledWith('file:///cache/gemini-resized.jpg', {
        idempotent: true,
      });
    });

    it('still deletes temporary resized photo when reading fails', async () => {
      (readAsStringAsync as jest.Mock).mockRejectedValueOnce(new Error('Read failed'));

      await expect(prepareGeminiPhotoBase64('file:///photos/original-meal.jpg')).rejects.toThrow(
        'Read failed'
      );
      expect(deleteAsync).toHaveBeenCalledWith('file:///cache/gemini-resized.jpg', {
        idempotent: true,
      });
    });
  });

  describe('classifyWithGeminiFlashLite', () => {
    it('sends API key only via x-goog-api-key header, strips EXIF, and normalizes structured output', async () => {
      const longNote = 'あ'.repeat(150);
      const mockFetch = jest.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      mealNames: ['サバの味噌煮定食', '焼き魚定食', '鯖味噌'],
                      cuisineType: '和食',
                      noteDraft: longNote,
                      confidence: 0.91,
                    }),
                  },
                ],
              },
            },
          ],
        }),
      })) as unknown as typeof fetch;

      const outcome = await classifyWithGeminiFlashLite({
        photoUri: 'file:///photos/meal.jpg',
        apiKey: 'AIzaSyFakeKeyHeaderOnly123456',
        fetchFn: mockFetch,
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [requestUrl, requestInit] = (mockFetch as jest.Mock).mock.calls[0] as [
        string,
        RequestInit,
      ];
      expect(requestUrl).toBe(
        `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_FLASH_LITE_MODEL_ID}:generateContent`
      );
      expect(requestUrl).not.toContain('key=');
      expect(requestUrl).not.toContain('AIza');
      expect(requestInit.headers).toEqual({
        'Content-Type': 'application/json',
        'x-goog-api-key': 'AIzaSyFakeKeyHeaderOnly123456',
      });

      const body = JSON.parse(String(requestInit.body)) as {
        contents: Array<{ parts: Array<{ text?: string; inlineData?: { data: string } }> }>;
      };
      expect(body.contents[0]?.parts[1]?.inlineData?.data).toBe('base64-jpeg-payload');

      expect(outcome.status).toBe('success');
      if (outcome.status === 'success') {
        expect(outcome.modelVersion).toBe(GEMINI_FLASH_LITE_MODEL_ID);
        expect(outcome.suggestions.source).toBe(GEMINI_FLASH_LITE_SOURCE_ID);
        expect(outcome.suggestions.mealNames.map(item => item.value)).toEqual([
          'サバの味噌煮定食',
          '焼き魚定食',
          '鯖味噌',
        ]);
        expect(outcome.suggestions.cuisineTypes.map(item => item.value)).toEqual(['和食']);
        expect(outcome.suggestions.noteDraft?.value.length).toBe(120);
      }
    });

    it('drops invalid cuisine values via normalizer while keeping valid meal names', async () => {
      const mockFetch = jest.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      mealNames: ['ラーメン', 'ラーメン', '醤油ラーメン'],
                      cuisineType: 'イタリアン',
                      noteDraft: null,
                      confidence: 0.8,
                    }),
                  },
                ],
              },
            },
          ],
        }),
      })) as unknown as typeof fetch;

      const outcome = await classifyWithGeminiFlashLite({
        photoUri: 'file:///photos/ramen.jpg',
        apiKey: 'AIzaSyFakeKeyValid123456789',
        fetchFn: mockFetch,
      });

      expect(outcome.status).toBe('success');
      if (outcome.status === 'success') {
        expect(outcome.suggestions.mealNames.map(item => item.value)).toEqual([
          'ラーメン',
          '醤油ラーメン',
        ]);
        expect(outcome.suggestions.cuisineTypes).toEqual([]);
        expect(outcome.suggestions.noteDraft).toBeNull();
      }
    });

    it('maps HTTP 401/403, 429, 500, offline errors, invalid JSON, timeout, and abort to structured errors', async () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(jest.fn());

      try {
        const authOutcome = await classifyWithGeminiFlashLite({
          photoUri: 'file:///photos/meal.jpg',
          apiKey: 'AIzaSyBadKey123456789012345',
          preparePhotoBase64: async () => 'base64',
          fetchFn: (async () => ({ ok: false, status: 403 })) as unknown as typeof fetch,
        });
        expect(authOutcome).toMatchObject({ status: 'error', errorCode: 'E_GEMINI_AUTH' });

        const rateOutcome = await classifyWithGeminiFlashLite({
          photoUri: 'file:///photos/meal.jpg',
          apiKey: 'AIzaSyKey123456789012345678',
          preparePhotoBase64: async () => 'base64',
          fetchFn: (async () => ({ ok: false, status: 429 })) as unknown as typeof fetch,
        });
        expect(rateOutcome).toMatchObject({ status: 'error', errorCode: 'E_GEMINI_RATE_LIMIT' });

        const serverOutcome = await classifyWithGeminiFlashLite({
          photoUri: 'file:///photos/meal.jpg',
          apiKey: 'AIzaSyKey123456789012345678',
          preparePhotoBase64: async () => 'base64',
          fetchFn: (async () => ({ ok: false, status: 502 })) as unknown as typeof fetch,
        });
        expect(serverOutcome).toMatchObject({ status: 'error', errorCode: 'E_GEMINI_HTTP' });

        const offlineOutcome = await classifyWithGeminiFlashLite({
          photoUri: 'file:///photos/meal.jpg',
          apiKey: 'AIzaSySecretOfflineKey123456',
          preparePhotoBase64: async () => 'base64',
          fetchFn: (async () => {
            throw new TypeError('Network request failed for key AIzaSySecretOfflineKey123456');
          }) as unknown as typeof fetch,
        });
        expect(offlineOutcome).toMatchObject({ status: 'error', errorCode: 'E_GEMINI_OFFLINE' });
        for (const call of warnSpy.mock.calls) {
          expect(JSON.stringify(call)).not.toContain('AIzaSySecretOfflineKey123456');
        }

        const invalidOutcome = await classifyWithGeminiFlashLite({
          photoUri: 'file:///photos/meal.jpg',
          apiKey: 'AIzaSyKey123456789012345678',
          preparePhotoBase64: async () => 'base64',
          fetchFn: (async () => ({
            ok: true,
            status: 200,
            json: async () => ({ candidates: [{ content: { parts: [{ text: '{not-json' }] } }] }),
          })) as unknown as typeof fetch,
        });
        expect(invalidOutcome).toMatchObject({
          status: 'error',
          errorCode: 'E_GEMINI_INVALID_RESPONSE',
        });

        const timeoutOutcome = await classifyWithGeminiFlashLite({
          photoUri: 'file:///photos/meal.jpg',
          apiKey: 'AIzaSyKey123456789012345678',
          timeoutMs: 10,
          preparePhotoBase64: async () => 'base64',
          fetchFn: ((_url: string, init?: RequestInit) =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                const abortErr = new Error('Aborted');
                abortErr.name = 'AbortError';
                reject(abortErr);
              });
            })) as unknown as typeof fetch,
        });
        expect(timeoutOutcome).toMatchObject({ status: 'error', errorCode: 'E_GEMINI_TIMEOUT' });

        const callerController = new AbortController();
        callerController.abort();
        const abortedOutcome = await classifyWithGeminiFlashLite({
          photoUri: 'file:///photos/meal.jpg',
          apiKey: 'AIzaSyKey123456789012345678',
          signal: callerController.signal,
          preparePhotoBase64: async () => 'base64',
        });
        expect(abortedOutcome).toMatchObject({ status: 'error', errorCode: 'E_GEMINI_ABORTED' });

        const missingKeyOutcome = await classifyWithGeminiFlashLite({
          photoUri: 'file:///photos/meal.jpg',
          apiKey: '  ',
        });
        expect(missingKeyOutcome).toMatchObject({
          status: 'error',
          errorCode: 'E_GEMINI_MISSING_KEY',
        });
      } finally {
        warnSpy.mockRestore();
      }
    });
  });
});
