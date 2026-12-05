import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Img,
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
  SECONDARY_VECTOR_COMPARE,
  WALKTHROUGH_90S_FRAMES,
  WALKTHROUGH_CAPTIONS,
} from '../videoCatalog';
import {
  AnimatedByteCounter,
  BrandCaliperMark,
  CaptionOverlay,
  EditorialCanvas,
  EditorialHeading,
  RealPdfSideBySideZoom,
  RealPdfSplitCompare,
  resolveMediaSrc,
} from '../components/VideoPrimitives';

const TRANSITION_FRAMES = 12;

// 7 scenes minus 6 * 12 overlap = 2772 - 72 = 2700 frames (90.0s @ 30fps)

// Scene 1: 300f (0:00 - 0:10) — Portal Rejection -> Zero-Upload Browser Architecture
const ScenePrivacyHero: React.FC<{ comparePair: RealPdfComparePair }> = ({ comparePair }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const rejectShake =
    frame > 16 && frame < 44 ? Math.sin(frame * 1.7) * interpolate(frame, [16, 44], [9, 0]) : 0;
  const resolveSpring = spring({
    frame: Math.max(0, frame - 78),
    fps,
    config: { damping: 16, stiffness: 120 },
  });
  const cardFlipOpacity = interpolate(frame, [74, 96], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const badgePop = spring({
    frame: Math.max(0, frame - 115),
    fps,
    config: { damping: 14, stiffness: 140 },
  });

  return (
    <EditorialCanvas chapterLabel="Zero-Upload Speed" showTimecode>
      <div
        style={{
          position: 'absolute',
          inset: '110px 80px 95px',
          display: 'grid',
          gridTemplateColumns: '1.08fr 0.92fr',
          gap: 54,
          alignItems: 'center',
        }}
      >
        <div>
          <EditorialHeading
            kicker="LOCAL BROWSER ENGINE"
            title="Hit exact KB limits without touching a server."
            subtitle="Government portals, KYC packets, and academic forms reject oversized PDFs instantly. PressDocumentFit shrinks and verifies everything right inside browser memory."
          />

          <div
            style={{
              marginTop: 28,
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: 14,
              opacity: badgePop,
              transform: `translateY(${interpolate(badgePop, [0, 1], [16, 0])}px)`,
            }}
          >
            {[
              { label: 'Server Uploads', val: '0 Bytes', color: '#16A34A' },
              { label: 'Strict Target', val: comparePair.targetLabel, color: '#1D4ED8' },
              { label: 'Offline Ready', val: '100% Local', color: '#111827' },
            ].map((stat) => (
              <div
                key={stat.label}
                style={{
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #E4E7EC',
                  borderRadius: 14,
                  padding: '16px 18px',
                  boxShadow: '0 8px 20px rgba(17,24,39,0.04)',
                }}
              >
                <div style={{ fontSize: 14, color: '#6B7280', fontWeight: 500 }}>{stat.label}</div>
                <div
                  style={{
                    fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                    fontSize: 22,
                    fontWeight: 700,
                    color: stat.color,
                    marginTop: 4,
                  }}
                >
                  {stat.val}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Dynamic Rejection -> Instant Local Pass Card */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1.5px solid #FCA5A5',
              borderRadius: 18,
              padding: 26,
              boxShadow: '0 14px 36px rgba(17,24,39,0.07)',
              transform: `translateX(${rejectShake}px)`,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 15, fontWeight: 600, color: '#6B7280' }}>
                Portal Upload Check
              </span>
              <span
                style={{
                  fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                  fontSize: 14,
                  fontWeight: 700,
                  color: '#DC2626',
                  backgroundColor: '#FEF2F2',
                  padding: '4px 10px',
                  borderRadius: 6,
                }}
              >
                REJECTED · {comparePair.originalSizeLabel}
              </span>
            </div>
            <div
              style={{
                marginTop: 12,
                fontSize: 20,
                fontWeight: 700,
                color: '#991B1B',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {comparePair.title} exceeds {comparePair.targetLabel}
            </div>
          </div>

          <div
            style={{
              backgroundColor: '#F0FDF4',
              border: '1.5px solid #86EFAC',
              borderRadius: 18,
              padding: 28,
              boxShadow: '0 18px 42px rgba(22,163,74,0.12)',
              opacity: cardFlipOpacity,
              transform: `translateY(${interpolate(resolveSpring, [0, 1], [22, 0])}px) scale(${0.96 + 0.04 * resolveSpring})`,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <BrandCaliperMark size={30} caliperOffsetPx={0} />
                <span style={{ fontSize: 17, fontWeight: 700, color: '#14532D' }}>
                  Solved Inside Browser Memory
                </span>
              </div>
              <span
                style={{
                  fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                  fontSize: 15,
                  fontWeight: 700,
                  color: '#FFFFFF',
                  backgroundColor: '#16A34A',
                  padding: '5px 12px',
                  borderRadius: 6,
                }}
              >
                PASSED · {comparePair.compressedSizeLabel}
              </span>
            </div>
            <div style={{ marginTop: 12, fontSize: 17, color: '#166534', lineHeight: 1.4 }}>
              Zero network transfer · Sharp typography &amp; color stamps preserved under{' '}
              <strong>{comparePair.targetLabel}</strong>.
            </div>
          </div>
        </div>
      </div>
    </EditorialCanvas>
  );
};

// Scene 2: 450f (15.0s) — Binary-Search KB Solver + 4 Adaptive Codecs
const SceneSolverAndCodecs: React.FC<{ comparePair: RealPdfComparePair }> = ({ comparePair }) => {
  const frame = useCurrentFrame();
  const activeModeIdx = Math.min(3, Math.floor(frame / 108));

  const dpiStep =
    frame < 55 ? 240 : frame < 110 ? 180 : frame < 165 ? 128 : frame < 210 ? 152 : 144;
  const passCount = Math.min(5, 1 + Math.floor(frame / 42));
  const solverBar = interpolate(frame, [15, 200], [10, 100], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const modes = [
    {
      name: 'Auto Clarity Router',
      codec: 'Per-Page Hybrid',
      desc: 'Routes text, color scans, and monochrome forms to the sharpest encoder automatically.',
    },
    {
      name: 'Color MRC',
      codec: '1-Bit Ink + Clean Bg',
      desc: 'Keeps 6pt ink needle-sharp while shielding signatures, photos, and color seals.',
    },
    {
      name: 'Auto Gray',
      codec: '2-Bit Anti-Aliased Flate',
      desc: 'Preserves shaded tables and form lines with zero blocky JPEG artifacts.',
    },
    {
      name: 'Crisp BW',
      codec: 'ITU-T T.6 CCITT G4',
      desc: 'Strips gray paper noise and locks tiny numerals crisp even under 100 KB.',
    },
  ];

  return (
    <EditorialCanvas chapterLabel="KB Target Solver" showTimecode>
      <div
        style={{
          position: 'absolute',
          inset: '108px 80px 95px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 24,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
            gap: 24,
          }}
        >
          <EditorialHeading
            kicker="21-STEP BINARY-SEARCH ENGINE"
            title="Measures real PDF bytes—never blurry slider guesses."
            subtitle="Searches upward across 21 DPI steps until your file hits the highest readable resolution under your byte ceiling."
            maxWidth={1180}
          />

          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E4E7EC',
              borderRadius: 14,
              padding: '14px 20px',
              minWidth: 260,
              textAlign: 'right',
            }}
          >
            <div style={{ fontSize: 13, color: '#6B7280', fontWeight: 600 }}>
              SOLVER PASS {passCount} / 5
            </div>
            <div
              style={{
                fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                fontSize: 30,
                fontWeight: 700,
                color: passCount >= 5 ? '#16A34A' : '#1D4ED8',
                marginTop: 2,
              }}
            >
              {dpiStep} DPI {passCount >= 5 ? '✓' : ''}
            </div>
          </div>
        </div>

        <AnimatedByteCounter
          fromMb={4.8}
          toKb={181.0}
          startFrame={18}
          endFrame={195}
          targetLabel={comparePair.targetLabel}
        />

        {/* Progress Bar */}
        <div
          style={{
            height: 8,
            borderRadius: 999,
            backgroundColor: '#E5E7EB',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: `${solverBar}%`,
              height: '100%',
              backgroundColor: solverBar > 94 ? '#16A34A' : '#1D4ED8',
              borderRadius: 999,
            }}
          />
        </div>

        {/* 4 Adaptive Codec Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 18 }}>
          {modes.map((m, idx) => {
            const active = idx === activeModeIdx;
            return (
              <div
                key={m.name}
                style={{
                  backgroundColor: active ? '#EFF6FF' : '#FFFFFF',
                  border: `1.5px solid ${active ? '#1D4ED8' : '#E4E7EC'}`,
                  borderRadius: 16,
                  padding: 20,
                  transform: active ? 'translateY(-4px)' : 'translateY(0)',
                  boxShadow: active ? '0 14px 30px rgba(29,78,216,0.13)' : 'none',
                }}
              >
                <div
                  style={{
                    fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                    fontSize: 13,
                    fontWeight: 600,
                    color: active ? '#1D4ED8' : '#6B7280',
                  }}
                >
                  {m.codec}
                </div>
                <div
                  style={{
                    fontFamily: '"Bricolage Grotesque", ui-sans-serif, sans-serif',
                    fontSize: 23,
                    fontWeight: 700,
                    color: '#111827',
                    marginTop: 6,
                  }}
                >
                  {m.name}
                </div>
                <p style={{ fontSize: 15, lineHeight: 1.45, color: '#4B5563', marginTop: 8, marginBottom: 0 }}>
                  {m.desc}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </EditorialCanvas>
  );
};

// Scene 3: 510f (17.0s) — Real PDF Comparison + 150% Zoom + Multi-File Batch ZIP
const SceneRealProofAndBatch: React.FC<{ comparePair: RealPdfComparePair }> = ({ comparePair }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // 0..240: Interactive Split Sweep + Loupe; 240..510: 150% Side-by-Side + Batch ZIP Vector Proof
  const isSplit = frame < 245;
  const zoomReveal = spring({
    frame: Math.max(0, frame - 245),
    fps,
    config: { damping: 16, stiffness: 120 },
  });

  return (
    <EditorialCanvas chapterLabel="Real PDF Proof" showTimecode>
      <div
        style={{
          position: 'absolute',
          inset: '104px 80px 95px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
        }}
      >
        {isSplit ? (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '0.84fr 1.16fr',
              gap: 48,
              alignItems: 'center',
            }}
          >
            <div>
              <EditorialHeading
                kicker="LIVE BEFORE / AFTER INSPECTOR"
                title="Proof on genuine PDFs before downloading."
                subtitle="Sweep the caliper directly across real input and output renders—confirm crisp borders, tables, and red official stamps."
              />
              <div
                style={{
                  marginTop: 22,
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #E4E7EC',
                  borderRadius: 14,
                  padding: 18,
                  fontSize: 16,
                }}
              >
                <div style={{ fontWeight: 700, color: '#111827' }}>{comparePair.title}</div>
                <div style={{ marginTop: 6, color: '#4B5563' }}>
                  {comparePair.codecLabel} ·{' '}
                  <strong style={{ color: '#16A34A' }}>
                    {comparePair.originalSizeLabel} → {comparePair.compressedSizeLabel} ({comparePair.reductionLabel})
                  </strong>
                </div>
              </div>
            </div>

            <RealPdfSplitCompare
              comparePair={comparePair}
              sweepStartFrame={16}
              sweepEndFrame={210}
              width={860}
              height={790}
              showZoomLoupe
            />
          </div>
        ) : (
          <div style={{ opacity: zoomReveal }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-end',
                justifyContent: 'space-between',
                gap: 24,
                marginBottom: 20,
              }}
            >
              <EditorialHeading
                kicker="150% LEGIBILITY & BATCH ZIP EXPORT"
                title="Pixel-sharp print, scaled to full submission folders."
                subtitle="Inspect enlarged typography side by side or compress dozens of scans and vector reports into one ZIP."
                maxWidth={1120}
              />
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 14,
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #BFDBFE',
                  borderRadius: 14,
                  padding: '10px 16px',
                  flexShrink: 0,
                }}
              >
                <Img
                  src={resolveMediaSrc(SECONDARY_VECTOR_COMPARE.previewSrc)}
                  style={{
                    width: 44,
                    height: 60,
                    objectFit: 'cover',
                    borderRadius: 6,
                    border: '1px solid #E4E7EC',
                  }}
                />
                <div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#111827' }}>
                    {SECONDARY_VECTOR_COMPARE.title}
                  </div>
                  <div style={{ fontSize: 13, color: '#1D4ED8', fontWeight: 600 }}>
                    {SECONDARY_VECTOR_COMPARE.originalSizeLabel} → {SECONDARY_VECTOR_COMPARE.optimizedSizeLabel} · ZIP Ready
                  </div>
                </div>
              </div>
            </div>
            <RealPdfSideBySideZoom comparePair={comparePair} zoomFactor={1.25} />
          </div>
        )}
      </div>
    </EditorialCanvas>
  );
};

// Scene 4: 450f (15.0s) — PDF Editor Studio + Live Inline Edit + Commit History
const SceneEditorStudio: React.FC = () => {
  const frame = useCurrentFrame();
  const textEdited = frame > 125;
  const sigStamped = frame > 235;
  const activeCommit = frame < 125 ? 0 : frame < 235 ? 1 : 2;
  const activeKeyIdx = Math.floor((frame % 180) / 60);

  const commits = [
    { id: 'c1', msg: 'Imported original contract.pdf', time: '11:20' },
    { id: 'c2', msg: 'Updated approval status & header date', time: '11:22' },
    { id: 'c3', msg: 'Placed signature block & stamp', time: '11:24' },
  ];

  return (
    <EditorialCanvas chapterLabel="PDF Editor Studio" showTimecode>
      <div
        style={{
          position: 'absolute',
          inset: '108px 80px 95px',
          display: 'grid',
          gridTemplateColumns: '1.04fr 0.96fr',
          gap: 44,
          alignItems: 'center',
        }}
      >
        <div>
          <EditorialHeading
            kicker="DIRECT PDF & RICH DOCS EDITOR"
            title="Edit native PDF text or compose full Rich Docs."
            subtitle="Click any PDF text line to edit cleanly in-place, build multi-page documents from templates, and restore past edits in Commit History."
          />

          {/* Interactive Shortcut Bar */}
          <div style={{ marginTop: 24, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {['Ctrl+Z Undo', 'Ctrl+X Cut', 'Ctrl+Y Redo', 'Font Auto-Match', 'Rich Docs Writer'].map(
              (shortcut, idx) => {
                const lit = idx === activeKeyIdx;
                return (
                  <div
                    key={shortcut}
                    style={{
                      padding: '9px 14px',
                      borderRadius: 9,
                      backgroundColor: lit ? '#EFF6FF' : '#FFFFFF',
                      border: `1.5px solid ${lit ? '#1D4ED8' : '#E4E7EC'}`,
                      color: lit ? '#1D4ED8' : '#111827',
                      fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                      fontSize: 15,
                      fontWeight: 600,
                    }}
                  >
                    {shortcut}
                  </div>
                );
              }
            )}
          </div>

          {/* Commit History Live Checkout Card */}
          <div
            style={{
              marginTop: 20,
              backgroundColor: '#FFFFFF',
              border: '1px solid #E4E7EC',
              borderRadius: 16,
              padding: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 700, color: '#6B7280' }}>
              COMMIT HISTORY · CLICK TO PREVIEW OR RESTORE
            </div>
            {commits.map((c, idx) => {
              const selected = idx === activeCommit;
              return (
                <div
                  key={c.id}
                  style={{
                    padding: '11px 14px',
                    borderRadius: 10,
                    backgroundColor: selected ? '#EFF6FF' : '#F9FAFB',
                    border: `1.5px solid ${selected ? '#1D4ED8' : '#E4E7EC'}`,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <span style={{ fontSize: 16, fontWeight: 600, color: '#111827' }}>{c.msg}</span>
                  <span
                    style={{
                      fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                      fontSize: 13,
                      fontWeight: 600,
                      color: selected ? '#1D4ED8' : '#6B7280',
                    }}
                  >
                    {selected ? 'ACTIVE VIEW' : c.time}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Simulated Live Document Canvas */}
        <div
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #D0D5DD',
            borderRadius: 18,
            padding: 34,
            boxShadow: '0 20px 50px rgba(17,24,39,0.08)',
            display: 'flex',
            flexDirection: 'column',
            gap: 18,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              paddingBottom: 14,
              borderBottom: '1px solid #E4E7EC',
              fontSize: 15,
              color: '#6B7280',
              fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
            }}
          >
            <span>Submission_Form_2026.pdf · Page 1</span>
            <span style={{ color: '#1D4ED8', fontWeight: 600 }}>Send to Compressor →</span>
          </div>

          <div style={{ fontSize: 26, fontWeight: 700, color: '#111827' }}>
            Official Verification Certificate
          </div>

          <div
            style={{
              padding: '14px 18px',
              borderRadius: 10,
              border: textEdited ? '1.5px solid #1D4ED8' : '1.5px dashed #9CA3AF',
              backgroundColor: textEdited ? '#EFF6FF' : '#F9FAFB',
              fontSize: 19,
              fontWeight: 600,
              color: textEdited ? '#1E3A8A' : '#4B5563',
            }}
          >
            Status: {textEdited ? 'FINAL APPROVED — VERIFIED 2026' : 'DRAFT PENDING REVIEW'}
          </div>

          <div style={{ fontSize: 16, lineHeight: 1.5, color: '#4B5563' }}>
            Font metrics, kerning, and line alignment match original embedded PDF styles cleanly
            with zero server font round-trips.
          </div>

          <div
            style={{
              marginTop: 8,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingTop: 16,
              borderTop: '1px solid #ECEEF2',
            }}
          >
            <div style={{ fontSize: 15, color: '#6B7280' }}>Authorized Signature</div>
            <div
              style={{
                padding: '10px 22px',
                borderRadius: 10,
                border: `1.5px solid ${sigStamped ? '#16A34A' : '#D1D5DB'}`,
                backgroundColor: sigStamped ? '#F0FDF4' : '#F9FAFB',
                color: sigStamped ? '#166534' : '#9CA3AF',
                fontWeight: 700,
                fontSize: 17,
              }}
            >
              {sigStamped ? '✓ Signed & Sealed' : 'Drop Signature Here'}
            </div>
          </div>
        </div>
      </div>
    </EditorialCanvas>
  );
};

// Scene 5: 420f (14.0s) — 7 Browser-Local PDF Tools Hub
const SceneToolsHub: React.FC = () => {
  const frame = useCurrentFrame();
  const activeTool = Math.min(5, Math.floor(frame / 66));

  const tools = [
    { name: 'Merge PDFs', desc: 'Combine submission packets in drag-and-drop order.' },
    { name: 'Split by Range', desc: 'Extract selected pages or split every N pages cleanly.' },
    { name: 'Page Organizer', desc: 'Reorder, rotate 90°, duplicate, or remove page thumbnails.' },
    { name: 'Images ↔ PDF', desc: 'Convert PNG/JPEG scans to crisp A4 or extract pages.' },
    { name: 'Watermark & Numbers', desc: 'Stamp diagonal watermarks and auto-number footers.' },
    { name: 'Metadata Stripper', desc: 'Inspect and wipe hidden author/creator properties.' },
  ];

  return (
    <EditorialCanvas chapterLabel="7 PDF Tools" showTimecode>
      <div
        style={{
          position: 'absolute',
          inset: '108px 80px 95px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 26,
        }}
      >
        <EditorialHeading
          kicker="ALL-IN-ONE VECTOR UTILITIES"
          title="Seven PDF tools built right into the same workspace."
          subtitle="Assemble your exact packet locally, then hand output straight to the 200 KB compressor in one click."
          maxWidth={1320}
        />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 18 }}>
          {tools.map((t, idx) => {
            const active = idx === activeTool;
            return (
              <div
                key={t.name}
                style={{
                  backgroundColor: active ? '#EFF6FF' : '#FFFFFF',
                  border: `1.5px solid ${active ? '#1D4ED8' : '#E4E7EC'}`,
                  borderRadius: 16,
                  padding: 22,
                  boxShadow: active ? '0 12px 28px rgba(29,78,216,0.12)' : 'none',
                }}
              >
                <div style={{ fontSize: 22, fontWeight: 700, color: '#111827' }}>{t.name}</div>
                <p style={{ fontSize: 16, color: '#4B5563', marginTop: 8, marginBottom: 0 }}>{t.desc}</p>
              </div>
            );
          })}
        </div>

        <div
          style={{
            alignSelf: 'flex-start',
            padding: '12px 20px',
            borderRadius: 10,
            backgroundColor: '#111827',
            color: '#FFFFFF',
            fontSize: 16,
            fontWeight: 600,
          }}
        >
          Every tool output → Instant 1-Click Handoff to KB Compressor or PDF Editor
        </div>
      </div>
    </EditorialCanvas>
  );
};

// Scene 6: 372f (12.4s) — Local Folders, Timestamps, Restore Original & F11 Fullscreen
const SceneFilesAndFocus: React.FC = () => {
  const frame = useCurrentFrame();
  const restored = frame > 190;

  return (
    <EditorialCanvas chapterLabel="Files & Fullscreen" showTimecode>
      <div
        style={{
          position: 'absolute',
          inset: '110px 80px 95px',
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 48,
          alignItems: 'center',
        }}
      >
        <EditorialHeading
          kicker="LOCAL WORKSPACE SAFETY"
          title="Folders, timestamps, Restore Original & F11 Fullscreen."
          subtitle="Sort multi-portal packets into local folders, audit upload/edit times, reverse compression safely anytime, or expand to distraction-free Fullscreen."
        />

        <div
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #E4E7EC',
            borderRadius: 18,
            padding: 28,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
            boxShadow: '0 16px 40px rgba(17,24,39,0.06)',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingBottom: 12,
              borderBottom: '1px solid #E4E7EC',
            }}
          >
            <span style={{ fontSize: 18, fontWeight: 700, color: '#111827' }}>
              Folder: Portal Submissions (3)
            </span>
            <span
              style={{
                padding: '5px 12px',
                borderRadius: 8,
                backgroundColor: '#EFF6FF',
                color: '#1D4ED8',
                fontSize: 14,
                fontWeight: 600,
              }}
            >
              F11 Fullscreen Ready
            </span>
          </div>

          <div
            style={{
              padding: 18,
              borderRadius: 12,
              backgroundColor: restored ? '#EFF6FF' : '#F7F8FA',
              border: `1.5px solid ${restored ? '#1D4ED8' : '#E4E7EC'}`,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 14,
            }}
          >
            <div>
              <div style={{ fontSize: 18, fontWeight: 700, color: '#111827' }}>
                FORMASI_CPNS_2026.pdf
              </div>
              <div style={{ fontSize: 14, color: '#4B5563', marginTop: 4 }}>
                {restored
                  ? 'Restored Original · 4.80 MB unmodified bytes active'
                  : 'Uploaded 11:40 · Edited 11:42 · 4.80 MB → 181.0 KB'}
              </div>
            </div>
            <div
              style={{
                padding: '9px 14px',
                borderRadius: 8,
                backgroundColor: restored ? '#1D4ED8' : '#FFFFFF',
                border: '1px solid #BFDBFE',
                color: restored ? '#FFFFFF' : '#1D4ED8',
                fontSize: 14,
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              {restored ? '✓ Restored' : 'Restore Original'}
            </div>
          </div>

          <div
            style={{
              padding: 16,
              borderRadius: 12,
              backgroundColor: '#F0FDF4',
              border: '1px solid #BBF7D0',
              fontSize: 15,
              color: '#166534',
              fontWeight: 600,
            }}
          >
            Auto-saved locally in browser storage (Off / 1 Day / 7 Days)
          </div>
        </div>
      </div>
    </EditorialCanvas>
  );
};

// Scene 7: 270f (9.0s) — Portal Benchmarks + Final CTA
const ScenePortalResultsClose: React.FC<{ comparePair: RealPdfComparePair }> = ({ comparePair }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 16, stiffness: 120 } });

  return (
    <EditorialCanvas chapterLabel="Portal Results" showTimecode>
      <AbsoluteFill
        style={{
          alignItems: 'center',
          justifyContent: 'center',
          padding: '90px 80px',
          textAlign: 'center',
        }}
      >
        <div
          style={{
            transform: `scale(${0.94 + 0.06 * pop})`,
            opacity: pop,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            width: '100%',
            maxWidth: 1120,
          }}
        >
          <BrandCaliperMark size={84} caliperOffsetPx={interpolate(pop, [0, 1], [3, 0])} />
          <h1
            style={{
              fontFamily: '"Bricolage Grotesque", ui-sans-serif, sans-serif',
              fontSize: 68,
              fontWeight: 700,
              letterSpacing: '-0.03em',
              color: '#111827',
              marginTop: 18,
              marginBottom: 10,
            }}
          >
            PressDocumentFit
          </h1>
          <p style={{ fontSize: 25, color: '#4B5563', maxWidth: 880, margin: 0 }}>
            Exact {comparePair.originalSizeLabel} → {comparePair.compressedSizeLabel} precision,
            complete PDF studio, zero server uploads.
          </p>

          <div
            style={{
              marginTop: 28,
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: 16,
              width: '100%',
            }}
          >
            {[
              { label: 'Strict 100 KB ID Scan', res: '2.41 MB → 94.2 KB' },
              { label: '200 KB Exam Packet', res: `${comparePair.originalSizeLabel} → ${comparePair.compressedSizeLabel}` },
              { label: '500 KB Audit Report', res: '12.6 MB → 468.0 KB' },
            ].map((row) => (
              <div
                key={row.label}
                style={{
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #E4E7EC',
                  borderRadius: 14,
                  padding: '16px 20px',
                }}
              >
                <div style={{ fontSize: 15, color: '#6B7280', fontWeight: 500 }}>{row.label}</div>
                <div
                  style={{
                    fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                    fontSize: 20,
                    fontWeight: 700,
                    color: '#16A34A',
                    marginTop: 4,
                  }}
                >
                  {row.res}
                </div>
              </div>
            ))}
          </div>
        </div>
      </AbsoluteFill>
    </EditorialCanvas>
  );
};

export const PressDocumentFitWalkthrough90s: React.FC<PressDocumentFitVideoProps> = ({
  showCaptions = true,
  comparePair = DEFAULT_COMPARE_PAIR,
}) => {
  const frame = useCurrentFrame();
  const caption = getCaptionForFrame(WALKTHROUGH_CAPTIONS, frame, showCaptions);

  return (
    <AbsoluteFill>
      <Audio
        src={resolveMediaSrc('remotion-assets/bgm-walkthrough-90s.mp3')}
        pauseWhenBuffering={false}
        acceptableTimeShiftInSeconds={2.5}
        loop
        volume={(f) =>
          interpolate(
            f,
            [0, 15, WALKTHROUGH_90S_FRAMES - 45, WALKTHROUGH_90S_FRAMES],
            [0, 0.45, 0.45, 0],
            { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
          )
        }
      />

      <TransitionSeries>
        <TransitionSeries.Sequence durationInFrames={300}>
          <ScenePrivacyHero comparePair={comparePair} />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={slide({ direction: 'from-right' })}
          timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
        />
        <TransitionSeries.Sequence durationInFrames={450}>
          <SceneSolverAndCodecs comparePair={comparePair} />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={fade()}
          timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
        />
        <TransitionSeries.Sequence durationInFrames={510}>
          <SceneRealProofAndBatch comparePair={comparePair} />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={slide({ direction: 'from-right' })}
          timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
        />
        <TransitionSeries.Sequence durationInFrames={450}>
          <SceneEditorStudio />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={fade()}
          timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
        />
        <TransitionSeries.Sequence durationInFrames={420}>
          <SceneToolsHub />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={slide({ direction: 'from-right' })}
          timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
        />
        <TransitionSeries.Sequence durationInFrames={372}>
          <SceneFilesAndFocus />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={fade()}
          timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
        />
        <TransitionSeries.Sequence durationInFrames={270}>
          <ScenePortalResultsClose comparePair={comparePair} />
        </TransitionSeries.Sequence>
      </TransitionSeries>

      <CaptionOverlay text={caption} />
    </AbsoluteFill>
  );
};
