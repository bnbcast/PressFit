import React from 'react';
import {
  AbsoluteFill,
  Audio,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { linearTiming, TransitionSeries } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';
import type { PressDocumentFitVideoProps, RealPdfComparePair } from '../videoCatalog';
import {
  DEFAULT_COMPARE_PAIR,
  getCaptionForFrame,
  LAUNCH_30S_FRAMES,
  LAUNCH_CAPTIONS,
} from '../videoCatalog';
import {
  AnimatedByteCounter,
  BrandCaliperMark,
  CaptionOverlay,
  EditorialCanvas,
  EditorialHeading,
  RealPdfSplitCompare,
  resolveMediaSrc,
} from '../components/VideoPrimitives';

const TRANSITION_FRAMES = 15;

// 6 scenes minus 5 * 15 overlap = 975 - 75 = 900 frames (30.0s @ 30fps)
const Scene1Hook: React.FC<{ comparePair: RealPdfComparePair }> = ({ comparePair }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const rejectShake =
    frame > 18 && frame < 44 ? Math.sin(frame * 1.6) * interpolate(frame, [18, 44], [10, 0]) : 0;
  const cardProgress = spring({
    frame: Math.max(0, frame - 48),
    fps,
    config: { damping: 16, stiffness: 120 },
  });
  const caliperPinch = interpolate(cardProgress, [0, 1], [3.6, 0]);

  return (
    <EditorialCanvas chapterLabel="Exact PDF Size">
      <div
        style={{
          position: 'absolute',
          inset: '110px 80px 80px',
          display: 'grid',
          gridTemplateColumns: '1.15fr 0.85fr',
          gap: 56,
          alignItems: 'center',
        }}
      >
        <div>
          <EditorialHeading
            kicker="PORTAL UPLOAD CEILING"
            title="Stop getting rejected at 200 KB."
            subtitle="PressDocumentFit shrinks multi-megabyte scans and vector PDFs to fit strict upload limits—100% locally in your browser."
          />

          <div
            style={{
              marginTop: 34,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 18,
              padding: '16px 24px',
              borderRadius: 14,
              backgroundColor: '#FFFFFF',
              border: '1px solid #E4E7EC',
              boxShadow: '0 8px 24px rgba(17,24,39,0.05)',
              transform: `scale(${0.92 + 0.08 * cardProgress})`,
              opacity: cardProgress,
            }}
          >
            <BrandCaliperMark size={52} caliperOffsetPx={caliperPinch} />
            <div>
              <div
                style={{
                  fontFamily: '"Bricolage Grotesque", ui-sans-serif, sans-serif',
                  fontSize: 28,
                  fontWeight: 700,
                  color: '#111827',
                }}
              >
                PressDocumentFit
              </div>
              <div style={{ fontSize: 18, color: '#4B5563' }}>
                Zero server uploads · Instant local engine
              </div>
            </div>
          </div>
        </div>

        {/* Animated Portal Rejection Card */}
        <div
          style={{
            backgroundColor: '#FFFFFF',
            border: '1.5px solid #FCA5A5',
            borderRadius: 20,
            padding: 36,
            boxShadow: '0 20px 48px rgba(17,24,39,0.08)',
            transform: `translateX(${rejectShake}px)`,
          }}
        >
          <div style={{ fontSize: 16, fontWeight: 600, color: '#6B7280' }}>
            Government &amp; Academic Portal Upload
          </div>
          <div
            style={{
              marginTop: 18,
              padding: 24,
              borderRadius: 14,
              backgroundColor: '#FEF2F2',
              border: '1px solid #FECACA',
            }}
          >
            <div style={{ fontSize: 22, fontWeight: 700, color: '#991B1B' }}>
              Upload Rejected
            </div>
            <div
              style={{
                marginTop: 8,
                fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                fontVariantNumeric: 'tabular-nums',
                fontSize: 20,
                color: '#B91C1C',
              }}
            >
              {comparePair.title} ({comparePair.originalSizeLabel})
            </div>
            <div style={{ marginTop: 10, fontSize: 18, color: '#7F1D1D' }}>
              Maximum allowed file size is {comparePair.targetLabel}.
            </div>
          </div>
        </div>
      </div>
    </EditorialCanvas>
  );
};

const Scene2Solver: React.FC<{ comparePair: RealPdfComparePair }> = ({ comparePair }) => {
  const frame = useCurrentFrame();
  const stages = [
    { label: '01 · Inspect Structure', activeAt: 0 },
    { label: '02 · Clean & Separate Layers', activeAt: 32 },
    { label: '03 · Binary-Search DPI', activeAt: 64 },
    { label: '04 · Verify & Lock Ceiling', activeAt: 105 },
  ];

  const barWidth = interpolate(frame, [10, 125], [8, 100], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <EditorialCanvas chapterLabel="Binary-Search Solver">
      <div
        style={{
          position: 'absolute',
          inset: '110px 80px 90px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 34,
        }}
      >
        <EditorialHeading
          kicker="DETERMINISTIC BYTE CONVERGENCE"
          title="Highest readable DPI—strictly under your ceiling."
          subtitle="Real PDF byte measurement across a 21-step resolution ladder with Color MRC, Auto Gray, and Crisp 1-Bit G4 routing."
          maxWidth={1280}
        />

        <AnimatedByteCounter
          fromMb={4.8}
          toKb={181.0}
          startFrame={14}
          endFrame={115}
          targetLabel={comparePair.targetLabel}
        />

        {/* Progress Bar + 4 Stage Cards */}
        <div
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #E4E7EC',
            borderRadius: 16,
            padding: 26,
          }}
        >
          <div
            style={{
              height: 10,
              borderRadius: 999,
              backgroundColor: '#E5E7EB',
              overflow: 'hidden',
              marginBottom: 22,
            }}
          >
            <div
              style={{
                width: `${barWidth}%`,
                height: '100%',
                backgroundColor: barWidth > 94 ? '#16A34A' : '#1D4ED8',
                borderRadius: 999,
              }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16 }}>
            {stages.map((st) => {
              const reached = frame >= st.activeAt;
              return (
                <div
                  key={st.label}
                  style={{
                    padding: '16px 18px',
                    borderRadius: 12,
                    backgroundColor: reached ? '#EFF6FF' : '#F9FAFB',
                    border: `1px solid ${reached ? '#93C5FD' : '#E4E7EC'}`,
                    color: reached ? '#1E3A8A' : '#6B7280',
                    fontSize: 18,
                    fontWeight: 600,
                  }}
                >
                  {st.label}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </EditorialCanvas>
  );
};

const Scene3RealPdfCompare: React.FC<{ comparePair: RealPdfComparePair }> = ({
  comparePair,
}) => {
  return (
    <EditorialCanvas chapterLabel="Real PDF Comparison">
      <div
        style={{
          position: 'absolute',
          inset: '100px 80px 85px',
          display: 'grid',
          gridTemplateColumns: '0.88fr 1.12fr',
          gap: 56,
          alignItems: 'center',
        }}
      >
        <div>
          <EditorialHeading
            kicker="REAL DOCUMENT COMPARISON"
            title="Crisp tables, sharp ink, preserved stamps."
            subtitle="Sweep across genuine original and compressed pages—6pt numerals, thin borders, and color emblems stay crystal clear."
          />

          <div
            style={{
              marginTop: 30,
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 16,
            }}
          >
            <div
              style={{
                backgroundColor: '#FFFFFF',
                border: '1px solid #E4E7EC',
                borderRadius: 14,
                padding: 18,
              }}
            >
              <div style={{ fontSize: 15, color: '#6B7280' }}>Original PDF</div>
              <div
                style={{
                  fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                  fontSize: 28,
                  fontWeight: 700,
                  marginTop: 4,
                  color: '#111827',
                }}
              >
                {comparePair.originalSizeLabel}
              </div>
              <div style={{ fontSize: 15, color: '#6B7280', marginTop: 4 }}>
                {comparePair.pageCountLabel}
              </div>
            </div>

            <div
              style={{
                backgroundColor: '#F0FDF4',
                border: '1.5px solid #86EFAC',
                borderRadius: 14,
                padding: 18,
              }}
            >
              <div style={{ fontSize: 15, color: '#166534', fontWeight: 600 }}>
                {comparePair.codecLabel}
              </div>
              <div
                style={{
                  fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                  fontSize: 28,
                  fontWeight: 700,
                  marginTop: 4,
                  color: '#16A34A',
                }}
              >
                {comparePair.compressedSizeLabel}
              </div>
              <div style={{ fontSize: 15, color: '#15803D', marginTop: 4, fontWeight: 600 }}>
                {comparePair.reductionLabel}
              </div>
            </div>
          </div>
        </div>

        <RealPdfSplitCompare
          comparePair={comparePair}
          sweepStartFrame={18}
          sweepEndFrame={165}
          width={830}
          height={820}
          showZoomLoupe
        />
      </div>
    </EditorialCanvas>
  );
};

const Scene4EditorAndTools: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cardLift = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 17, stiffness: 120 },
  });

  return (
    <EditorialCanvas chapterLabel="PDF Editor & Tools">
      <div
        style={{
          position: 'absolute',
          inset: '110px 80px 90px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 32,
        }}
      >
        <EditorialHeading
          kicker="COMPLETE DOCUMENT SUITE"
          title="Edit text, inspect history, merge & split."
          subtitle="Full native PDF editing alongside dedicated batch page tools—without switching apps."
          maxWidth={1280}
        />

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 28,
            transform: `translateY(${interpolate(cardLift, [0, 1], [24, 0])}px)`,
            opacity: cardLift,
          }}
        >
          {/* PDF Editor Panel */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E4E7EC',
              borderRadius: 18,
              padding: 30,
              boxShadow: '0 12px 32px rgba(17,24,39,0.06)',
            }}
          >
            <div style={{ fontSize: 26, fontWeight: 700, color: '#111827' }}>
              PDF Editor Studio
            </div>
            <p style={{ fontSize: 18, color: '#4B5563', marginTop: 8 }}>
              Modify detected PDF text directly, write multi-page Rich Docs, draw shapes,
              or preview any past commit in one click.
            </p>
            <div
              style={{
                marginTop: 22,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                fontSize: 16,
              }}
            >
              <div
                style={{
                  padding: '12px 16px',
                  borderRadius: 10,
                  backgroundColor: '#EFF6FF',
                  border: '1px solid #BFDBFE',
                  color: '#1E40AF',
                }}
              >
                Ctrl+Z / Ctrl+X / Ctrl+Y · Instant Canvas Undo &amp; Redo
              </div>
              <div
                style={{
                  padding: '12px 16px',
                  borderRadius: 10,
                  backgroundColor: '#F9FAFB',
                  border: '1px solid #E4E7EC',
                  color: '#374151',
                }}
              >
                Commit #3 · Updated signature block · Preview version
              </div>
            </div>
          </div>

          {/* PDF Tools Hub Panel */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E4E7EC',
              borderRadius: 18,
              padding: 30,
              boxShadow: '0 12px 32px rgba(17,24,39,0.06)',
            }}
          >
            <div style={{ fontSize: 26, fontWeight: 700, color: '#111827' }}>
              7 Browser-Local PDF Tools
            </div>
            <p style={{ fontSize: 18, color: '#4B5563', marginTop: 8 }}>
              Clean vector manipulation with single-click handoff straight back into the
              target-size compressor.
            </p>
            <div
              style={{
                marginTop: 22,
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 10,
                fontSize: 17,
                fontWeight: 600,
                color: '#111827',
              }}
            >
              {[
                'Merge PDFs',
                'Split by Range',
                'Organize & Rotate',
                'Images to PDF',
                'PDF to PNG/JPEG',
                'Watermark & Numbers',
              ].map((tool) => (
                <div
                  key={tool}
                  style={{
                    padding: '12px 14px',
                    borderRadius: 10,
                    backgroundColor: '#F7F8FA',
                    border: '1px solid #E4E7EC',
                  }}
                >
                  {tool}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </EditorialCanvas>
  );
};

const Scene5FilesAndPrivacy: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const reveal = spring({ frame, fps, config: { damping: 18, stiffness: 120 } });

  return (
    <EditorialCanvas chapterLabel="Files & Local Safety">
      <div
        style={{
          position: 'absolute',
          inset: '110px 80px 90px',
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 48,
          alignItems: 'center',
        }}
      >
        <div>
          <EditorialHeading
            kicker="LOCAL WORKSPACE SAFETY"
            title="Folders, edit timestamps & Restore Original."
            subtitle="Accidentally over-compressed a file? Restore original bytes in one click. Every buffer stays strictly inside local browser memory."
          />
        </div>

        <div
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #E4E7EC',
            borderRadius: 18,
            padding: 28,
            boxShadow: '0 14px 36px rgba(17,24,39,0.06)',
            opacity: reveal,
            transform: `translateY(${interpolate(reveal, [0, 1], [18, 0])}px)`,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              paddingBottom: 14,
              borderBottom: '1px solid #E4E7EC',
              fontSize: 18,
              fontWeight: 700,
            }}
          >
            <span>Portal Submission Packet /</span>
            <span style={{ color: '#16A34A' }}>0 KB Uploaded</span>
          </div>

          <div style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div
              style={{
                padding: 16,
                borderRadius: 12,
                backgroundColor: '#F7F8FA',
                border: '1px solid #E4E7EC',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div>
                <div style={{ fontSize: 18, fontWeight: 600 }}>FORMASI_CPNS_2026.pdf</div>
                <div style={{ fontSize: 14, color: '#6B7280', marginTop: 4 }}>
                  Uploaded 11:40 · Edited 11:42 · 4.80 MB → 181.0 KB
                </div>
              </div>
              <div
                style={{
                  padding: '8px 14px',
                  borderRadius: 8,
                  border: '1px solid #BFDBFE',
                  backgroundColor: '#EFF6FF',
                  color: '#1D4ED8',
                  fontSize: 15,
                  fontWeight: 600,
                }}
              >
                Restore Original
              </div>
            </div>

            <div
              style={{
                padding: 16,
                borderRadius: 12,
                backgroundColor: '#F0FDF4',
                border: '1px solid #BBF7D0',
                fontSize: 17,
                color: '#166534',
                fontWeight: 600,
              }}
            >
              Fullscreen workspace · Persistent browser storage (Off / 1d / 7d)
            </div>
          </div>
        </div>
      </div>
    </EditorialCanvas>
  );
};

const Scene6Finale: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const lock = spring({ frame, fps, config: { damping: 16, stiffness: 120 } });

  return (
    <EditorialCanvas>
      <AbsoluteFill
        style={{
          alignItems: 'center',
          justifyContent: 'center',
          padding: 80,
          textAlign: 'center',
        }}
      >
        <div
          style={{
            transform: `scale(${0.92 + 0.08 * lock})`,
            opacity: lock,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
          }}
        >
          <BrandCaliperMark size={108} caliperOffsetPx={interpolate(lock, [0, 1], [3, 0])} />
          <h1
            style={{
              fontFamily: '"Bricolage Grotesque", ui-sans-serif, sans-serif',
              fontSize: 82,
              fontWeight: 700,
              letterSpacing: '-0.03em',
              color: '#111827',
              marginTop: 26,
              marginBottom: 14,
            }}
          >
            PressDocumentFit
          </h1>
          <p style={{ fontSize: 30, color: '#4B5563', maxWidth: 920, margin: 0 }}>
            Exact PDF size. Full browser-local studio. Zero uploads.
          </p>
          <div
            style={{
              marginTop: 36,
              padding: '18px 36px',
              borderRadius: 12,
              backgroundColor: '#1D4ED8',
              color: '#FFFFFF',
              fontSize: 24,
              fontWeight: 600,
            }}
          >
            Open Workspace &amp; Compress Now
          </div>
        </div>
      </AbsoluteFill>
    </EditorialCanvas>
  );
};

export const PressDocumentFitLaunch30s: React.FC<PressDocumentFitVideoProps> = ({
  showCaptions = true,
  comparePair = DEFAULT_COMPARE_PAIR,
}) => {
  const frame = useCurrentFrame();
  const caption = getCaptionForFrame(LAUNCH_CAPTIONS, frame, showCaptions);

  return (
    <AbsoluteFill>
      <Audio
        src={resolveMediaSrc('remotion-assets/bgm-launch-30s.mp3')}
        pauseWhenBuffering={false}
        acceptableTimeShiftInSeconds={2.5}
        loop
        volume={(f) =>
          interpolate(
            f,
            [0, 15, LAUNCH_30S_FRAMES - 45, LAUNCH_30S_FRAMES],
            [0, 0.45, 0.45, 0],
            { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
          )
        }
      />

      <TransitionSeries>
        <TransitionSeries.Sequence durationInFrames={145}>
          <Scene1Hook comparePair={comparePair} />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={slide({ direction: 'from-right' })}
          timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
        />
        <TransitionSeries.Sequence durationInFrames={185}>
          <Scene2Solver comparePair={comparePair} />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={fade()}
          timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
        />
        <TransitionSeries.Sequence durationInFrames={205}>
          <Scene3RealPdfCompare comparePair={comparePair} />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={slide({ direction: 'from-right' })}
          timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
        />
        <TransitionSeries.Sequence durationInFrames={165}>
          <Scene4EditorAndTools />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={fade()}
          timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
        />
        <TransitionSeries.Sequence durationInFrames={135}>
          <Scene5FilesAndPrivacy />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={fade()}
          timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
        />
        <TransitionSeries.Sequence durationInFrames={140}>
          <Scene6Finale />
        </TransitionSeries.Sequence>
      </TransitionSeries>

      <CaptionOverlay text={caption} />
    </AbsoluteFill>
  );
};
