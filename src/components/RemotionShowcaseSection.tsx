import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import {
  FileCheck2,
  Film,
} from 'lucide-react';
import { PressDocumentFitLaunch30s } from '../remotion/compositions/PressDocumentFitLaunch30s';
import { PressDocumentFitWalkthrough90s } from '../remotion/compositions/PressDocumentFitWalkthrough90s';
import {
  DEFAULT_COMPARE_PAIR,
  FILM_CATALOG,
  formatTimecode,
  getActiveChapterForFrame,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
  type FilmId,
  type PressDocumentFitVideoProps,
  type RealPdfComparePair,
} from '../remotion/videoCatalog';

interface RemotionShowcaseSectionProps {
  workspaceComparePair: RealPdfComparePair | null;
  onOpenWorkspace: () => void;
  isSectionActive?: boolean;
}

const PLAYER_STYLE = {
  width: '100%',
  aspectRatio: '16 / 9',
} as const;

interface RemotionPlayerStageProps {
  playerRef: RefObject<PlayerRef | null>;
  selectedFilmId: FilmId;
  durationInFrames: number;
  fps: number;
  inputProps: PressDocumentFitVideoProps;
}

const RemotionPlayerStage = memo(function RemotionPlayerStage({
  playerRef,
  selectedFilmId,
  durationInFrames,
  fps,
  inputProps,
}: RemotionPlayerStageProps) {
  const component =
    selectedFilmId === 'launch-30s'
      ? PressDocumentFitLaunch30s
      : PressDocumentFitWalkthrough90s;

  return (
    <Player
      key={selectedFilmId}
      ref={playerRef}
      component={component}
      inputProps={inputProps}
      durationInFrames={durationInFrames}
      fps={fps}
      compositionWidth={VIDEO_WIDTH}
      compositionHeight={VIDEO_HEIGHT}
      style={PLAYER_STYLE}
      controls
      allowFullscreen
      clickToPlay
      spaceKeyToPlayOrPause
      acknowledgeRemotionLicense
    />
  );
});

export function RemotionShowcaseSection({
  workspaceComparePair,
  onOpenWorkspace,
  isSectionActive = true,
}: RemotionShowcaseSectionProps) {
  const playerRef = useRef<PlayerRef>(null);
  const stageContainerRef = useRef<HTMLDivElement>(null);
  const lastDisplaySecondRef = useRef(0);
  const [isPlayerVisible, setIsPlayerVisible] = useState(false);
  const [selectedFilmId, setSelectedFilmId] = useState<FilmId>('launch-30s');
  const [compareSourceMode, setCompareSourceMode] = useState<'benchmark' | 'workspace'>(
    'benchmark'
  );
  const [currentFrame, setCurrentFrame] = useState(0);

  const selectedFilm = useMemo(
    () => FILM_CATALOG.find((item) => item.id === selectedFilmId) ?? FILM_CATALOG[0],
    [selectedFilmId]
  );

  const effectiveComparePair = useMemo(() => {
    if (compareSourceMode === 'workspace' && workspaceComparePair) {
      return workspaceComparePair;
    }
    return DEFAULT_COMPARE_PAIR;
  }, [compareSourceMode, workspaceComparePair]);

  const inputProps = useMemo<PressDocumentFitVideoProps>(
    () => ({
      showCaptions: true,
      comparePair: effectiveComparePair,
    }),
    [effectiveComparePair]
  );

  useEffect(() => {
    if (!isSectionActive) {
      playerRef.current?.pause();
    }
  }, [isSectionActive]);

  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsPlayerVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setIsPlayerVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // If user clears queue while viewing workspace PDF compare, fall back cleanly to bundled benchmark
  useEffect(() => {
    if (compareSourceMode === 'workspace' && !workspaceComparePair) {
      setCompareSourceMode('benchmark');
    }
  }, [compareSourceMode, workspaceComparePair]);

  // Track active frame from Remotion Player at 1Hz granularity so parent UI updates never feedback into Player
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;

    const onFrameUpdate = (event: { detail: { frame: number } }) => {
      const nextFrame = Math.max(0, Math.round(event.detail.frame));
      const nextSecond = Math.floor(nextFrame / selectedFilm.fps);
      if (nextSecond === lastDisplaySecondRef.current) return;
      lastDisplaySecondRef.current = nextSecond;
      setCurrentFrame(nextFrame);
    };

    player.addEventListener('frameupdate', onFrameUpdate);
    return () => {
      player.removeEventListener('frameupdate', onFrameUpdate);
    };
  }, [selectedFilmId, selectedFilm.fps]);

  const handleSelectFilm = useCallback((id: FilmId) => {
    lastDisplaySecondRef.current = 0;
    setSelectedFilmId(id);
    setCurrentFrame(0);
  }, []);

  const handleJumpToChapter = useCallback(
    (startFrame: number) => {
      lastDisplaySecondRef.current = Math.floor(startFrame / selectedFilm.fps);
      setCurrentFrame(startFrame);
      playerRef.current?.seekTo(startFrame);
      playerRef.current?.play();
    },
    [selectedFilm.fps]
  );

  const activeChapter = useMemo(
    () => (selectedFilmId === 'walkthrough-90s' ? getActiveChapterForFrame(currentFrame) : null),
    [selectedFilmId, currentFrame]
  );

  return (
    <section
      id="showcase-films"
      aria-label="Product showcase films"
      data-testid="remotion-showcase-section"
      className="space-y-4 scroll-mt-20"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <div className="flex items-center gap-2 text-xs font-medium text-[#1D4ED8]">
            <Film className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Product Walkthrough Films · Full 1080p MP4 with Audio</span>
          </div>
          <h2 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-[#111827]">
            Watch PressDocumentFit in action — 30s Reel &amp; 90s Walkthrough
          </h2>
          <p className="mt-1.5 text-sm text-[#4B5563]">
            Powered by real before/after PDF page renders and original soundtrack. Switch between
            the 30-second launch reel and punchy 90-second walkthrough, or test with your own PDF.
          </p>
        </div>

        {/* Film Duration Switcher */}
        <div
          role="group"
          aria-label="Select product showcase film"
          className="mac-segmented flex w-full items-center gap-1 rounded-xl p-1 sm:w-auto"
        >
          {FILM_CATALOG.map((film) => {
            const active = film.id === selectedFilmId;
            return (
              <button
                key={film.id}
                type="button"
                aria-pressed={active}
                data-testid={`film-switch-${film.id}`}
                onClick={() => handleSelectFilm(film.id)}
                className={`min-h-[36px] flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all duration-150 active:scale-[0.98] whitespace-nowrap shrink-0 sm:flex-initial sm:px-3.5 focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                  active
                    ? 'mac-segmented-pill-active'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                {film.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Player Card */}
      <div className="mac-card overflow-hidden">
        {/* Top Control Bar */}
        <div className="flex flex-col gap-2.5 border-b border-[#E4E7EC] bg-[#F9FAFB] px-3.5 py-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-6 sm:py-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-mono font-medium text-[#1D4ED8] tabular-nums">
              {formatTimecode(currentFrame, selectedFilm.fps)} / {selectedFilm.durationLabel}
            </span>
          </div>

          <div className="flex w-full items-center gap-2 sm:w-auto">
            {/* Real PDF Source Selector */}
            <div
              role="group"
              aria-label="Real PDF comparison data source"
              className="grid w-full grid-cols-2 items-center gap-1 rounded-lg border border-[#E4E7EC] bg-white p-0.5 sm:flex sm:w-auto"
            >
              <button
                type="button"
                aria-pressed={compareSourceMode === 'benchmark'}
                data-testid="video-source-benchmark"
                onClick={() => setCompareSourceMode('benchmark')}
                className={`min-h-[32px] truncate rounded-md px-2 py-1 text-[11px] font-medium transition-colors sm:px-2.5 sm:text-xs ${
                  compareSourceMode === 'benchmark'
                    ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                Benchmark ({DEFAULT_COMPARE_PAIR.compressedSizeLabel})
              </button>
              <button
                type="button"
                aria-pressed={compareSourceMode === 'workspace'}
                data-testid="video-source-workspace"
                onClick={() => {
                  if (workspaceComparePair) {
                    setCompareSourceMode('workspace');
                  } else {
                    onOpenWorkspace();
                  }
                }}
                className={`inline-flex min-h-[32px] items-center justify-center gap-1 truncate rounded-md px-2 py-1 text-[11px] font-medium transition-colors sm:gap-1.5 sm:px-2.5 sm:text-xs ${
                  compareSourceMode === 'workspace'
                    ? 'bg-[#F0FDF4] text-[#16A34A]'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                <FileCheck2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {workspaceComparePair
                    ? `My PDF (${workspaceComparePair.compressedSizeLabel})`
                    : 'Compress Own PDF'}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* Embedded Remotion 16:9 Stage */}
        <div
          ref={stageContainerRef}
          data-testid="remotion-player-container"
          className="bg-[#F1F3F6] p-3 sm:p-5"
        >
          <div className="mx-auto max-w-[940px] overflow-hidden rounded-lg border border-[#D0D5DD] bg-[#F7F8FA] shadow-xs">
            {isPlayerVisible ? (
              <RemotionPlayerStage
                playerRef={playerRef}
                selectedFilmId={selectedFilmId}
                durationInFrames={selectedFilm.durationInFrames}
                fps={selectedFilm.fps}
                inputProps={inputProps}
              />
            ) : (
              <div className="flex aspect-video w-full items-center justify-center bg-[#F1F3F6] text-xs font-medium text-[#6B7280]">
                Loading interactive showcase…
              </div>
            )}
          </div>
        </div>

        {/* Topic Jump Strip (90-Second Walkthrough) */}
        {selectedFilmId === 'walkthrough-90s' && (
          <div
            aria-label="Walkthrough highlights"
            className="border-t border-[#E4E7EC] bg-white px-4 py-4 sm:px-6"
          >
            <div className="mb-2.5 flex items-center justify-between text-xs">
              <span className="font-semibold text-[#111827]">
                Jump to topic (Real PDF comparison &amp; tools tour)
              </span>
              <span className="font-mono text-[#6B7280] tabular-nums">
                {activeChapter ? activeChapter.title : 'Zero-Upload Speed'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              {selectedFilm.chapters.map((chapter) => {
                const isActive = activeChapter?.id === chapter.id;
                return (
                  <button
                    key={chapter.id}
                    type="button"
                    data-testid={`chapter-jump-${chapter.id}`}
                    onClick={() => handleJumpToChapter(chapter.startFrame)}
                    className={`flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                      isActive
                        ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1E3A8A]'
                        : 'border-[#E4E7EC] bg-[#F9FAFB] text-[#374151] hover:border-[#BFDBFE] hover:bg-white'
                    }`}
                  >
                    <span className="font-mono text-[11px] font-semibold text-[#1D4ED8] tabular-nums">
                      {formatTimecode(chapter.startFrame, selectedFilm.fps)}
                    </span>
                    <span className="mt-0.5 line-clamp-1 text-xs font-semibold">
                      {chapter.title}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
