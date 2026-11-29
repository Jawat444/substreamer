jest.mock('react-native', () => ({
  TurboModuleRegistry: { get: () => null },
  AppState: { addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
  Platform: { OS: 'android' },
}));

jest.mock('../../store/persistence/kvStorage', () =>
  require('../../store/persistence/__mocks__/kvStorage'),
);

const playerStoreState: {
  currentTrack: unknown;
  currentTrackIndex: number | null;
  queue: unknown[];
  position: number;
  duration: number;
  bufferedPosition: number;
  error: string | null;
  retrying: boolean;
  playbackState: string;
} = {
  currentTrack: null,
  currentTrackIndex: null,
  queue: [],
  position: 0,
  duration: 100,
  bufferedPosition: 0,
  error: null,
  retrying: false,
  playbackState: 'idle',
};

const mockSetCurrentTrack = jest.fn((track: unknown, index?: number | null) => {
  playerStoreState.currentTrack = track;
  if (index !== undefined) playerStoreState.currentTrackIndex = index;
});
const mockSetQueue = jest.fn((q: unknown[]) => {
  playerStoreState.queue = q;
});
const mockAddQueueFormat = jest.fn();

const buildPlayerState = () => ({
  ...playerStoreState,
  setCurrentTrack: mockSetCurrentTrack,
  setPlaybackState: jest.fn(),
  setQueue: mockSetQueue,
  setProgress: jest.fn(),
  setError: jest.fn(),
  setRetrying: jest.fn(),
  setQueueLoading: jest.fn(),
  setQueueFormats: jest.fn(),
  addQueueFormat: mockAddQueueFormat,
  clearQueueFormats: jest.fn(),
  setTrackSource: jest.fn(),
});

jest.mock('../../store/playerStore', () => ({
  playerStore: {
    getState: jest.fn(() => buildPlayerState()),
    setState: jest.fn(),
  },
}));

const mockToastFail = jest.fn();
jest.mock('../../store/playbackToastStore', () => ({
  playbackToastStore: {
    getState: jest.fn(() => ({ show: jest.fn(), succeed: jest.fn(), fail: mockToastFail })),
  },
}));

jest.mock('../../store/serverInfoStore', () => ({
  serverInfoStore: { getState: jest.fn(() => ({ extensions: [] })) },
}));

jest.mock('../scrobbleService', () => ({
  addCompletedScrobble: jest.fn(),
  sendNowPlaying: jest.fn(),
}));

jest.mock('../imageCacheService', () => ({
  resolveDisplayImages: jest.fn(async (subjects: unknown[]) =>
    subjects.map(() => ({ coverArtId: undefined, uri: null, isRemote: false })),
  ),
}));

jest.mock('../sslTrustService', () => ({
  syncProxyUpstreams: jest.fn(() => Promise.resolve()),
}));

jest.mock('../musicCacheService', () => ({
  getLocalTrackUri: jest.fn().mockReturnValue(null),
  waitForTrackMapsReady: jest.fn(() => Promise.resolve()),
}));

jest.mock('../../store/musicCacheStore', () => ({
  musicCacheStore: { getState: jest.fn(() => ({ cachedSongs: {} })) },
  completeSongFromCache: (song: unknown) => song,
}));

const mockOfflineMode = { offlineMode: false };
jest.mock('../../store/offlineModeStore', () => ({
  offlineModeStore: { getState: jest.fn(() => mockOfflineMode) },
}));

jest.mock('../subsonicService');

const mockPersistQueue = jest.fn();
jest.mock('../queuePersistenceService', () => ({
  persistQueue: (...args: unknown[]) => mockPersistQueue(...args),
  persistCurrentIndex: jest.fn(),
  persistPositionIfDue: jest.fn(),
  flushPosition: jest.fn(),
  clearPersistedQueue: jest.fn(),
  getPersistedQueue: jest.fn().mockReturnValue(null),
  getPersistedPosition: jest.fn().mockReturnValue(null),
}));

import { connectivityStore } from '../../store/connectivityStore';
import { playbackSettingsStore } from '../../store/playbackSettingsStore';
import {
  clearQueue,
  initPlayer,
  playTrack,
} from '../playerService';
import {
  getCoverArtUrl,
  getSimilarSongs,
  getSimilarSongs2,
  getStreamUrl,
  type Child,
} from '../subsonicService';

const rnqp = require('react-native-queue-player');
const mockTP = rnqp.__trackPlayer as Record<string, jest.Mock>;
const emit = rnqp.__emit as (name: string, ...args: unknown[]) => void;

const makeChild = (id: string, overrides?: Partial<Child>): Child =>
  ({
    id,
    title: `Song ${id}`,
    artist: 'Test Artist',
    artistId: 'artist-1',
    album: 'Test Album',
    coverArt: `cover-${id}`,
    duration: 200,
    ...overrides,
  }) as Child;

const flush = async () => {
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeAll(async () => {
  jest.spyOn(console, 'log').mockImplementation();
  jest.spyOn(console, 'warn').mockImplementation();
  await initPlayer();
});

afterAll(() => {
  jest.restoreAllMocks();
});

beforeEach(async () => {
  await clearQueue();
  jest.clearAllMocks();
  playerStoreState.currentTrack = null;
  playerStoreState.currentTrackIndex = null;
  playerStoreState.queue = [];
  mockTP.getState.mockReturnValue('playing');
  mockTP.getCurrentTrackIndex.mockReturnValue(0);
  playbackSettingsStore.setState({
    autoplayEnabled: true,
    repeatMode: 'off',
  });
  connectivityStore.setState({
    hasConnection: true,
    isServerReachable: true,
  });
  mockOfflineMode.offlineMode = false;
  (getCoverArtUrl as jest.Mock).mockReturnValue('https://example.com/art.jpg');
  (getStreamUrl as jest.Mock).mockReturnValue('https://example.com/stream.mp3');
  (getSimilarSongs as jest.Mock).mockResolvedValue([]);
  (getSimilarSongs2 as jest.Mock).mockResolvedValue([]);
});

describe('playerService autoplay', () => {
  it('does not trigger when autoplayEnabled is false', async () => {
    playbackSettingsStore.setState({ autoplayEnabled: false });
    const q = [makeChild('s1')];
    await playTrack(q[0], q);

    emit('trackChange', { id: 's1' }, 0, 'play');
    emit('queueEnd');
    await flush();

    expect(getSimilarSongs).not.toHaveBeenCalled();
    expect(getSimilarSongs2).not.toHaveBeenCalled();
    expect(mockTP.addToQueue).not.toHaveBeenCalled();
  });

  it('does not trigger when repeatMode is all or one', async () => {
    const q = [makeChild('s1')];
    await playTrack(q[0], q);

    playbackSettingsStore.setState({ repeatMode: 'all' });
    emit('trackChange', { id: 's1' }, 0, 'auto-advance');
    await flush();

    playbackSettingsStore.setState({ repeatMode: 'one' });
    emit('queueEnd');
    await flush();

    expect(getSimilarSongs).not.toHaveBeenCalled();
    expect(getSimilarSongs2).not.toHaveBeenCalled();
  });

  it('skips gracefully when offline, disconnected, or server unreachable', async () => {
    const q = [makeChild('s1')];
    await playTrack(q[0], q);

    mockOfflineMode.offlineMode = true;
    emit('trackChange', { id: 's1' }, 0, 'play');
    await flush();

    mockOfflineMode.offlineMode = false;
    connectivityStore.setState({ hasConnection: false, isServerReachable: true });
    emit('trackChange', { id: 's1' }, 0, 'play');
    await flush();

    connectivityStore.setState({ hasConnection: true, isServerReachable: false });
    emit('queueEnd');
    await flush();

    expect(getSimilarSongs).not.toHaveBeenCalled();
    expect(getSimilarSongs2).not.toHaveBeenCalled();
    expect(mockToastFail).not.toHaveBeenCalled();
  });

  it('does not trigger on empty queue or before reaching the last track', async () => {
    emit('queueEnd');
    await flush();
    expect(getSimilarSongs).not.toHaveBeenCalled();

    const q = [makeChild('s1'), makeChild('s2')];
    await playTrack(q[0], q);
    emit('trackChange', { id: 's1' }, 0, 'play');
    await flush();

    expect(getSimilarSongs).not.toHaveBeenCalled();
  });

  it('extends the queue on last track using getSimilarSongs first with dedup and batch cap of 10', async () => {
    const q = [makeChild('s1'), makeChild('s2')];
    await playTrack(q[0], q);
    // Mark s1 as played via trackChange, then move to s2 (last track).
    emit('trackChange', { id: 's1' }, 0, 'play');
    await flush();

    const candidates: Child[] = [
      makeChild('s1'), // played + queued
      makeChild('s2'), // queued
      { title: 'Missing ID' } as Child,
      makeChild('a1'),
      makeChild('a1'), // duplicate in batch
      ...Array.from({ length: 12 }, (_, idx) => makeChild(`a${idx + 2}`)),
    ];
    (getSimilarSongs as jest.Mock).mockResolvedValueOnce(candidates);

    emit('trackChange', { id: 's2' }, 1, 'auto-advance');
    await flush();

    expect(getSimilarSongs).toHaveBeenCalledWith('s2', 20);
    expect(getSimilarSongs2).not.toHaveBeenCalled();
    expect(mockTP.addToQueue).toHaveBeenCalledTimes(1);
    const addedTracks = mockTP.addToQueue.mock.calls[0][0] as Array<{ id: string }>;
    expect(addedTracks).toHaveLength(10);
    expect(addedTracks.map((t) => t.id)).toEqual([
      'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10',
    ]);
    expect(mockAddQueueFormat).toHaveBeenCalledTimes(10);
    expect(playerStoreState.queue).toHaveLength(12);
    expect(mockPersistQueue).toHaveBeenLastCalledWith(
      expect.arrayContaining([expect.objectContaining({ id: 'a10' })]),
      1,
    );
    expect(mockTP.skipToIndex).not.toHaveBeenCalled();
    expect(mockTP.play).toHaveBeenCalledTimes(1); // only initial playTrack
  });

  it('falls back to getSimilarSongs2 when getSimilarSongs yields no fresh tracks and artistId exists', async () => {
    const q = [makeChild('s1')];
    await playTrack(q[0], q);
    (getSimilarSongs as jest.Mock).mockResolvedValueOnce([makeChild('s1')]); // already queued/played
    (getSimilarSongs2 as jest.Mock).mockResolvedValueOnce([makeChild('g1')]);

    emit('trackChange', { id: 's1' }, 0, 'play');
    await flush();

    expect(getSimilarSongs).toHaveBeenCalledWith('s1', 20);
    expect(getSimilarSongs2).toHaveBeenCalledWith('artist-1', 20);
    expect(playerStoreState.queue.map((c: any) => c.id)).toEqual(['s1', 'g1']);

    // When artistId is missing and getSimilarSongs is empty, skip getSimilarSongs2.
    const noArtist = makeChild('g2', { artistId: undefined });
    await playTrack(noArtist, [noArtist]);
    (getSimilarSongs as jest.Mock).mockResolvedValueOnce([]);
    emit('trackChange', { id: 'g2' }, 0, 'play');
    await flush();

    expect(getSimilarSongs).toHaveBeenCalledWith('g2', 20);
    expect(getSimilarSongs2).toHaveBeenCalledTimes(1);
  });

  it('fails silently without toast when no candidates or playable tracks exist, or on fetch error', async () => {
    const q = [makeChild('s1')];
    await playTrack(q[0], q);

    emit('trackChange', { id: 's1' }, 0, 'play');
    await flush();
    expect(mockTP.addToQueue).not.toHaveBeenCalled();
    expect(mockToastFail).not.toHaveBeenCalled();

    // Candidates returned, but getStreamUrl returns null so buildPlayableQueue returns empty
    (getSimilarSongs as jest.Mock).mockResolvedValueOnce([makeChild('u1')]);
    (getStreamUrl as jest.Mock).mockReturnValue(null);
    emit('queueEnd');
    await flush();
    expect(mockTP.addToQueue).not.toHaveBeenCalled();
    expect(mockToastFail).not.toHaveBeenCalled();

    // Rejection in getSimilarSongs
    (getStreamUrl as jest.Mock).mockReturnValue('https://example.com/stream.mp3');
    (getSimilarSongs as jest.Mock).mockRejectedValueOnce(new Error('network down'));
    emit('queueEnd');
    await flush();
    expect(mockToastFail).not.toHaveBeenCalled();
  });

  it('resumes playback from first appended track when triggered from onQueueEnd', async () => {
    const q = [makeChild('s1')];
    await playTrack(q[0], q);
    mockTP.play.mockClear();

    mockTP.getState.mockReturnValue('ended');
    (getSimilarSongs as jest.Mock).mockResolvedValueOnce([makeChild('r1'), makeChild('r2')]);

    emit('queueEnd');
    await flush();

    expect(mockTP.addToQueue).toHaveBeenCalledTimes(1);
    expect(mockTP.skipToIndex).toHaveBeenCalledWith(1);
    expect(mockTP.play).toHaveBeenCalledTimes(1);
  });

  it('deduplicates concurrent onTrackChange + onQueueEnd and still resumes on completion', async () => {
    const q = [makeChild('s1')];
    await playTrack(q[0], q);
    mockTP.play.mockClear();

    const deferred = createDeferred<Child[]>();
    (getSimilarSongs as jest.Mock).mockReturnValueOnce(deferred.promise);

    emit('trackChange', { id: 's1' }, 0, 'play');
    // Duplicate trackChange while in-flight hits the non-end branch of the lock.
    emit('trackChange', { id: 's1' }, 0, 'play');
    emit('queueEnd');
    await flush();

    expect(getSimilarSongs).toHaveBeenCalledTimes(1);

    deferred.resolve([makeChild('n1')]);
    await flush();

    expect(mockTP.addToQueue).toHaveBeenCalledTimes(1);
    expect(mockTP.skipToIndex).toHaveBeenCalledWith(1);
    expect(mockTP.play).toHaveBeenCalledTimes(1);
  });

  it('discards stale results when playTrack or clearQueue runs mid-fetch', async () => {
    const q1 = [makeChild('s1')];
    await playTrack(q1[0], q1);

    const deferred1 = createDeferred<Child[]>();
    (getSimilarSongs as jest.Mock).mockReturnValueOnce(deferred1.promise);
    emit('trackChange', { id: 's1' }, 0, 'play');

    // User starts a new queue before the first autoplay fetch finishes.
    const q2 = [makeChild('x1'), makeChild('x2')];
    await playTrack(q2[0], q2);

    deferred1.resolve([makeChild('stale-1')]);
    await flush();
    expect(mockTP.addToQueue).not.toHaveBeenCalled();
    expect(playerStoreState.queue.map((c: any) => c.id)).toEqual(['x1', 'x2']);

    // Also test clearQueue during tp.addToQueue
    const addDeferred = createDeferred<void>();
    (getSimilarSongs as jest.Mock).mockResolvedValueOnce([makeChild('n2')]);
    mockTP.addToQueue.mockReturnValueOnce(addDeferred.promise);
    emit('trackChange', { id: 'x2' }, 1, 'auto-advance');
    await flush();

    await clearQueue();
    addDeferred.resolve(undefined);
    await flush();
    expect(playerStoreState.queue).toEqual([]);
  });

  it('resumes on trackChange when engine state is already ended', async () => {
    const q = [makeChild('s1')];
    await playTrack(q[0], q);
    mockTP.play.mockClear();

    mockTP.getState.mockReturnValue('ended');
    (getSimilarSongs as jest.Mock).mockResolvedValueOnce([makeChild('e1')]);

    emit('trackChange', { id: 's1' }, 0, 'play');
    await flush();

    expect(mockTP.skipToIndex).toHaveBeenCalledWith(1);
    expect(mockTP.play).toHaveBeenCalledTimes(1);
  });

  it('discards stale results when playTrack runs mid-fallback getSimilarSongs2', async () => {
    const q1 = [makeChild('s1')];
    await playTrack(q1[0], q1);

    const deferred = createDeferred<Child[]>();
    (getSimilarSongs as jest.Mock).mockResolvedValueOnce([]);
    (getSimilarSongs2 as jest.Mock).mockReturnValueOnce(deferred.promise);
    emit('trackChange', { id: 's1' }, 0, 'play');
    await flush();

    const q2 = [makeChild('x1')];
    await playTrack(q2[0], q2);

    deferred.resolve([makeChild('stale-artist-fallback')]);
    await flush();

    expect(mockTP.addToQueue).not.toHaveBeenCalled();
  });

  it('discards results if autoplay is disabled mid-fetch', async () => {
    const q = [makeChild('s1')];
    await playTrack(q[0], q);

    const deferred = createDeferred<Child[]>();
    (getSimilarSongs as jest.Mock).mockReturnValueOnce(deferred.promise);
    emit('trackChange', { id: 's1' }, 0, 'play');

    playbackSettingsStore.setState({ autoplayEnabled: false });
    deferred.resolve([makeChild('should-skip')]);
    await flush();

    expect(mockTP.addToQueue).not.toHaveBeenCalled();
  });

  it('evicts the oldest playedTrackIds after 500 entries and clears on clearQueue', async () => {
    // Seed 500 distinct tracks (h0..h499). Playing 'seed-check' as the 501st
    // track forces eviction of h0 while h1..h499 stay in playedTrackIds.
    const historyQueue = Array.from({ length: 500 }, (_, i) => makeChild(`h${i}`));
    await playTrack(historyQueue[0], historyQueue);

    // Refresh h0 once to exercise the already-tracked branch, then play h1..h499.
    emit('trackChange', { id: 'h0' }, 0, 'play');
    for (let i = 1; i < 500; i++) {
      emit('trackChange', { id: `h${i}` }, i, 'auto-advance');
    }

    const checkQueue = [makeChild('seed-check')];
    await playTrack(checkQueue[0], checkQueue);

    (getSimilarSongs as jest.Mock).mockResolvedValueOnce([
      makeChild('h0'),   // evicted -> eligible
      makeChild('h1'),   // still in playedTrackIds -> excluded
      makeChild('h499'), // still in playedTrackIds -> excluded
    ]);
    emit('trackChange', { id: 'seed-check' }, 0, 'play');
    await flush();

    expect(playerStoreState.queue.map((c: any) => c.id)).toEqual(['seed-check', 'h0']);

    // Clearing queue resets playedTrackIds so h1 is eligible again.
    await clearQueue();
    await playTrack(checkQueue[0], checkQueue);
    (getSimilarSongs as jest.Mock).mockResolvedValueOnce([makeChild('h1')]);
    emit('trackChange', { id: 'seed-check' }, 0, 'play');
    await flush();

    expect(playerStoreState.queue.map((c: any) => c.id)).toEqual(['seed-check', 'h1']);
  });
});
