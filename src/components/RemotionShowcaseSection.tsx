import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import {
  Check,
  Download,
  FileCheck2,
  Film,
  Share2,
  Subtitles,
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
}: RemotionShowcaseSectionProps) {
  const playerRef = useRef<PlayerRef>(null);
  const lastDisplaySecondRef = useRef(0);
  const [selectedFilmId, setSelectedFilmId] = useState<FilmId>('launch-30s');
  const [compareSourceMode, setCompareSourceMode] = useState<'benchmark' | 'workspace'>(
    'benchmark'
  );
  const [showCaptions, setShowCaptions] = useState(true);
  const [copiedShareLink, setCopiedShareLink] = useState(false);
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
      showCaptions,
      comparePair: effectiveComparePair,
    }),
    [showCaptions, effectiveComparePair]
  );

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

  const handleCopyShareLink = useCallback(async () => {
    const url = `${window.location.origin}${selectedFilm.publicVideoUrl}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedShareLink(true);
      window.setTimeout(() => setCopiedShareLink(false), 2000);
    } catch {
      setCopiedShareLink(false);
    }
  }, [selectedFilm.publicVideoUrl]);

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
          className="flex items-center gap-1 rounded-lg bg-[#EDEFF3] p-1"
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
                className={`min-h-[38px] rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                  active
                    ? 'bg-white text-[#111827] shadow-xs'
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
      <div className="overflow-hidden rounded-xl border border-[#E4E7EC] bg-white">
        {/* Top Control Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E7EC] bg-[#F9FAFB] px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-[#111827]">{selectedFilm.tagline}</span>
            <span aria-hidden="true" className="text-[#CBD5E1]">
              ·
            </span>
            <span className="font-mono font-medium text-[#1D4ED8] tabular-nums">
              {formatTimecode(currentFrame, selectedFilm.fps)} / {selectedFilm.durationLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Real PDF Source Selector */}
            <div
              role="group"
              aria-label="Real PDF comparison data source"
              className="flex items-center gap-1 rounded-lg border border-[#E4E7EC] bg-white p-0.5"
            >
              <button
                type="button"
                aria-pressed={compareSourceMode === 'benchmark'}
                data-testid="video-source-benchmark"
                onClick={() => setCompareSourceMode('benchmark')}
                className={`min-h-[32px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  compareSourceMode === 'benchmark'
                    ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                Benchmark PDF ({DEFAULT_COMPARE_PAIR.compressedSizeLabel})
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
                className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  compareSourceMode === 'workspace'
                    ? 'bg-[#F0FDF4] text-[#16A34A]'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {workspaceComparePair
                    ? `My PDF (${workspaceComparePair.compressedSizeLabel})`
                    : 'Compress Own PDF'}
                </span>
              </button>
            </div>

            {/* Captions Toggle */}
            <button
              type="button"
              aria-pressed={showCaptions}
              data-testid="video-captions-toggle"
              onClick={() => setShowCaptions((prev) => !prev)}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showCaptions
                  ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                  : 'border-[#E4E7EC] bg-white text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              <Subtitles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Captions</span>
            </button>

            {/* Download Active MP4 */}
            <a
              href={selectedFilm.publicVideoUrl}
              download={selectedFilm.downloadFileName}
              data-testid="video-download-mp4"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1E40AF] whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download {selectedFilm.durationLabel} MP4</span>
            </a>

            {/* Copy Shareable MP4 URL */}
            <button
              type="button"
              data-testid="video-share-link"
              onClick={() => void handleCopyShareLink()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] transition-colors hover:bg-[#F3F4F6] whitespace-nowrap shrink-0"
            >
              {copiedShareLink ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#16A34A]" aria-hidden="true" />
                  <span>Link Copied</span>
                </>
              ) : (
                <>
                  <Share2 className="h-3.5 w-3.5 text-[#4B5563]" aria-hidden="true" />
                  <span>Share MP4 URL</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Embedded Remotion 16:9 Stage */}
        <div
          data-testid="remotion-player-container"
          className="bg-[#F1F3F6] p-3 sm:p-5"
        >
          <div className="mx-auto max-w-[940px] overflow-hidden rounded-lg border border-[#D0D5DD] bg-[#F7F8FA] shadow-xs">
            <RemotionPlayerStage
              playerRef={playerRef}
              selectedFilmId={selectedFilmId}
              durationInFrames={selectedFilm.durationInFrames}
              fps={selectedFilm.fps}
              inputProps={inputProps}
            />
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
