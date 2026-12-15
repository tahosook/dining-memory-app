/// <reference types="node" />

interface TimelineEvent {
  event?: string;
  label?: { name?: string } | null;
  actor?: { login?: string } | null;
}

interface MockResponse {
  ok: boolean;
  status: number;
  statusText?: string;
  headers?: { get: (name: string) => string | null };
  json: () => Promise<unknown>;
}

interface CheckPrLabelActorModule {
  isLatestLabelEventByOwner: (events: TimelineEvent[], labelName: string, owner: string) => boolean;
  parseNextLink: (linkHeader: string | null, baseApiUrl: URL) => string | null;
  resolveAllowTestDeletion: (options: {
    repo?: string;
    owner?: string;
    prNumber?: string | number;
    token?: string;
    labelName?: string;
    apiUrl?: string;
    fetchImpl?: (url: string, init?: RequestInit) => Promise<MockResponse>;
    timeoutMs?: number;
    maxPages?: number;
    logger?: { error: (msg: string) => void };
  }) => Promise<boolean>;
}

const checkPrLabelActor =
  require('../scripts/lib/check-pr-label-actor.cjs') as CheckPrLabelActorModule;

describe('check-pr-label-actor.cjs', () => {
  const silentLogger = { error: jest.fn() };

  beforeEach(() => {
    silentLogger.error.mockClear();
  });

  describe('isLatestLabelEventByOwner', () => {
    it('直近の allow-test-deletion labeled イベントの actor が owner なら true を返す', () => {
      const events: TimelineEvent[] = [
        { event: 'labeled', label: { name: 'governance' }, actor: { login: 'collaborator' } },
        { event: 'labeled', label: { name: 'allow-test-deletion' }, actor: { login: 'tahosook' } },
      ];
      expect(
        checkPrLabelActor.isLatestLabelEventByOwner(events, 'allow-test-deletion', 'tahosook')
      ).toBe(true);
    });

    it('コラボレーターが allow-test-deletion を付与した場合は false を返す', () => {
      const events: TimelineEvent[] = [
        {
          event: 'labeled',
          label: { name: 'allow-test-deletion' },
          actor: { login: 'collaborator' },
        },
      ];
      expect(
        checkPrLabelActor.isLatestLabelEventByOwner(events, 'allow-test-deletion', 'tahosook')
      ).toBe(false);
    });

    it('owner 付与後に外され、コラボレーターが再付与した場合は直近イベントで false になる', () => {
      const events: TimelineEvent[] = [
        { event: 'labeled', label: { name: 'allow-test-deletion' }, actor: { login: 'tahosook' } },
        {
          event: 'unlabeled',
          label: { name: 'allow-test-deletion' },
          actor: { login: 'tahosook' },
        },
        {
          event: 'labeled',
          label: { name: 'allow-test-deletion' },
          actor: { login: 'collaborator' },
        },
      ];
      expect(
        checkPrLabelActor.isLatestLabelEventByOwner(events, 'allow-test-deletion', 'tahosook')
      ).toBe(false);
    });

    it('コラボレーター付与後に外され、owner が再付与した場合は true になる', () => {
      const events: TimelineEvent[] = [
        {
          event: 'labeled',
          label: { name: 'allow-test-deletion' },
          actor: { login: 'collaborator' },
        },
        {
          event: 'unlabeled',
          label: { name: 'allow-test-deletion' },
          actor: { login: 'collaborator' },
        },
        { event: 'labeled', label: { name: 'allow-test-deletion' }, actor: { login: 'Tahosook' } },
      ];
      expect(
        checkPrLabelActor.isLatestLabelEventByOwner(events, 'allow-test-deletion', 'tahosook')
      ).toBe(true);
    });

    it('直近イベントが unlabeled または actor 不明(null)なら false を返す', () => {
      expect(
        checkPrLabelActor.isLatestLabelEventByOwner(
          [
            {
              event: 'labeled',
              label: { name: 'allow-test-deletion' },
              actor: { login: 'tahosook' },
            },
            {
              event: 'unlabeled',
              label: { name: 'allow-test-deletion' },
              actor: { login: 'tahosook' },
            },
          ],
          'allow-test-deletion',
          'tahosook'
        )
      ).toBe(false);

      expect(
        checkPrLabelActor.isLatestLabelEventByOwner(
          [{ event: 'labeled', label: { name: 'allow-test-deletion' }, actor: null }],
          'allow-test-deletion',
          'tahosook'
        )
      ).toBe(false);
    });
  });

  describe('resolveAllowTestDeletion', () => {
    it('ページネーションを辿り、2ページ目の owner labeled イベントで true を返す', async () => {
      const fetchMock = jest
        .fn<Promise<MockResponse>, [string, RequestInit?]>()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: {
            get: (name: string) =>
              name.toLowerCase() === 'link'
                ? '<https://api.github.com/repositories/1/issues/363/timeline?per_page=100&page=2>; rel="next"'
                : null,
          },
          json: async () => [
            {
              event: 'labeled',
              label: { name: 'allow-test-deletion' },
              actor: { login: 'collaborator' },
            },
          ],
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => [
            {
              event: 'labeled',
              label: { name: 'allow-test-deletion' },
              actor: { login: 'tahosook' },
            },
          ],
        });

      const result = await checkPrLabelActor.resolveAllowTestDeletion({
        repo: 'tahosook/dining-memory-app',
        owner: 'tahosook',
        prNumber: 363,
        token: 'test-token',
        fetchImpl: fetchMock,
        logger: silentLogger,
      });

      expect(result).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenNthCalledWith(
        1,
        'https://api.github.com/repos/tahosook/dining-memory-app/issues/363/timeline?per_page=100',
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer test-token',
          }),
        })
      );
    });

    it('API が非 2xx (403/500) を返した場合は false (fail-closed) を返す', async () => {
      const fetchMock = jest.fn<Promise<MockResponse>, [string, RequestInit?]>().mockResolvedValue({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        json: async () => ({ message: 'Resource not accessible by integration' }),
      });

      const result = await checkPrLabelActor.resolveAllowTestDeletion({
        repo: 'tahosook/dining-memory-app',
        owner: 'tahosook',
        prNumber: 363,
        token: 'test-token',
        fetchImpl: fetchMock,
        logger: silentLogger,
      });

      expect(result).toBe(false);
      expect(silentLogger.error).toHaveBeenCalled();
    });

    it('ネットワークエラーや不正 JSON、別オリジン Link、パラメータ欠落時はすべて false (fail-closed) を返す', async () => {
      const networkErrorFetch = jest
        .fn<Promise<MockResponse>, [string, RequestInit?]>()
        .mockRejectedValue(new Error('network down'));

      await expect(
        checkPrLabelActor.resolveAllowTestDeletion({
          repo: 'tahosook/dining-memory-app',
          owner: 'tahosook',
          prNumber: 363,
          token: 'test-token',
          fetchImpl: networkErrorFetch,
          logger: silentLogger,
        })
      ).resolves.toBe(false);

      const nonArrayFetch = jest
        .fn<Promise<MockResponse>, [string, RequestInit?]>()
        .mockResolvedValue({
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => ({ unexpected: true }),
        });

      await expect(
        checkPrLabelActor.resolveAllowTestDeletion({
          repo: 'tahosook/dining-memory-app',
          owner: 'tahosook',
          prNumber: 363,
          token: 'test-token',
          fetchImpl: nonArrayFetch,
          logger: silentLogger,
        })
      ).resolves.toBe(false);

      const crossOriginLinkFetch = jest
        .fn<Promise<MockResponse>, [string, RequestInit?]>()
        .mockResolvedValue({
          ok: true,
          status: 200,
          headers: {
            get: () => '<https://evil.example.com/timeline?page=2>; rel="next"',
          },
          json: async () => [
            {
              event: 'labeled',
              label: { name: 'allow-test-deletion' },
              actor: { login: 'tahosook' },
            },
          ],
        });

      await expect(
        checkPrLabelActor.resolveAllowTestDeletion({
          repo: 'tahosook/dining-memory-app',
          owner: 'tahosook',
          prNumber: 363,
          token: 'test-token',
          fetchImpl: crossOriginLinkFetch,
          logger: silentLogger,
        })
      ).resolves.toBe(false);

      await expect(
        checkPrLabelActor.resolveAllowTestDeletion({
          repo: 'invalid-repo',
          owner: 'tahosook',
          prNumber: 363,
          token: 'test-token',
          logger: silentLogger,
        })
      ).resolves.toBe(false);
    });
  });
});
