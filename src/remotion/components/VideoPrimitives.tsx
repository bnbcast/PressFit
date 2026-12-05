import React from 'react';
import {
  AbsoluteFill,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type { RealPdfComparePair } from '../videoCatalog';
import { formatTimecode } from '../videoCatalog';

export function resolveMediaSrc(src: string): string {
  if (
    src.startsWith('data:') ||
    src.startsWith('http://') ||
    src.startsWith('https://') ||
    src.startsWith('/')
  ) {
    return src;
  }
  if (
    typeof document !== 'undefined' &&
    typeof import.meta !== 'undefined' &&
    import.meta.env?.BASE_URL
  ) {
    return new URL(`${import.meta.env.BASE_URL}${src}`, document.baseURI).href;
  }
  return staticFile(src);
}

export const EditorialCanvas: React.FC<{
  children: React.ReactNode;
  chapterLabel?: string;
  showTimecode?: boolean;
  globalFrame?: number;
}> = ({ children, chapterLabel, showTimecode = false, globalFrame }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const displayFrame = typeof globalFrame === 'number' ? globalFrame : frame;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#F7F8FA',
        fontFamily: '"DM Sans", ui-sans-serif, system-ui, sans-serif',
        color: '#111827',
        overflow: 'hidden',
      }}
    >
      {/* Subtle architectural Swiss drafting grid */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage:
            'linear-gradient(to right, rgba(17,24,39,0.035) 1px, transparent 1px), linear-gradient(to bottom, rgba(17,24,39,0.035) 1px, transparent 1px)',
          backgroundSize: '64px 64px',
          pointerEvents: 'none',
        }}
      />

      {/* Quiet studio top edge accent */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 5,
          backgroundColor: '#1D4ED8',
        }}
      />

      {/* Top quiet brand header strip */}
      <div
        style={{
          position: 'absolute',
          top: 34,
          left: 64,
          right: 64,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          zIndex: 20,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <BrandCaliperMark size={34} />
          <span
            style={{
              fontFamily: '"Bricolage Grotesque", ui-sans-serif, sans-serif',
              fontSize: 26,
              fontWeight: 700,
              letterSpacing: '-0.02em',
              color: '#111827',
            }}
          >
            PressDocumentFit
          </span>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 18,
            fontSize: 19,
            color: '#4B5563',
            fontWeight: 500,
          }}
        >
          {chapterLabel && (
            <span style={{ color: '#111827', fontWeight: 600 }}>{chapterLabel}</span>
          )}
          {chapterLabel && showTimecode && (
            <span style={{ color: '#CBD5E1' }}>·</span>
          )}
          {showTimecode && (
            <span
              style={{
                fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                fontVariantNumeric: 'tabular-nums',
                color: '#1D4ED8',
                fontWeight: 600,
              }}
            >
              {formatTimecode(displayFrame, fps)}
            </span>
          )}
        </div>
      </div>

      {children}
    </AbsoluteFill>
  );
};

export const BrandCaliperMark: React.FC<{
  size?: number;
  caliperOffsetPx?: number;
}> = ({ size = 64, caliperOffsetPx = 0 }) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
    >
      <path
        d="M7 4.5h11.5L25 11v16.5a1.5 1.5 0 0 1-1.5 1.5h-16A1.5 1.5 0 0 1 6 27.5V6A1.5 1.5 0 0 1 7.5 4.5Z"
        fill="#FFFFFF"
        stroke="#111827"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path
        d="M18.5 4.5V11H25"
        fill="#EFF6FF"
        stroke="#111827"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path
        d="M10.25 14.5h7.5M10.25 18.5h11.5"
        stroke="#94A3B8"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <g transform={`translate(${-caliperOffsetPx}, 0)`}>
        <path
          d="M10.5 23.25h4.25m0 0-1.6-1.6m1.6 1.6-1.6 1.6"
          stroke="#1D4ED8"
          strokeWidth="1.95"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <g transform={`translate(${caliperOffsetPx}, 0)`}>
        <path
          d="M21.5 23.25h-4.25m0 0 1.6-1.6m-1.6 1.6 1.6 1.6"
          stroke="#1D4ED8"
          strokeWidth="1.95"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
};

export const EditorialHeading: React.FC<{
  kicker?: string;
  title: string;
  subtitle?: string;
  enterFrame?: number;
  maxWidth?: number;
  align?: 'left' | 'center';
}> = ({
  kicker,
  title,
  subtitle,
  enterFrame = 0,
  maxWidth = 1040,
  align = 'left',
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const rel = Math.max(0, frame - enterFrame);
  const progress = spring({
    frame: rel + 6,
    fps,
    config: { damping: 18, stiffness: 130, mass: 0.8 },
  });

  const translateY = interpolate(progress, [0, 1], [14, 0]);
  const opacity = interpolate(rel, [0, 8], [0.92, 1], { extrapolateRight: 'clamp' });

  return (
    <div
      style={{
        maxWidth,
        textAlign: align,
        opacity,
        transform: `translateY(${translateY}px)`,
      }}
    >
      {kicker && (
        <div
          style={{
            fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
            fontSize: 18,
            fontWeight: 600,
            color: '#1D4ED8',
            letterSpacing: '0.02em',
            marginBottom: 12,
          }}
        >
          {kicker}
        </div>
      )}
      <h1
        style={{
          fontFamily: '"Bricolage Grotesque", ui-sans-serif, sans-serif',
          fontSize: 64,
          lineHeight: 1.08,
          fontWeight: 700,
          letterSpacing: '-0.03em',
          color: '#111827',
          margin: 0,
          textWrap: 'balance',
        }}
      >
        {title}
      </h1>
      {subtitle && (
        <p
          style={{
            fontSize: 25,
            lineHeight: 1.45,
            color: '#4B5563',
            marginTop: 16,
            marginBottom: 0,
          }}
        >
          {subtitle}
        </p>
      )}
    </div>
  );
};

export const AnimatedByteCounter: React.FC<{
  fromMb?: number;
  toKb?: number;
  startFrame?: number;
  endFrame?: number;
  targetLabel?: string;
}> = ({
  fromMb = 4.8,
  toKb = 181.0,
  startFrame = 10,
  endFrame = 90,
  targetLabel = '≤ 200 KB',
}) => {
  const frame = useCurrentFrame();
  const progress = interpolate(frame, [startFrame, endFrame], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  // Smooth ease-out curve
  const eased = 1 - Math.pow(1 - progress, 3);
  const startKb = fromMb * 1024;
  const currentKb = startKb + (toKb - startKb) * eased;
  const displayStr =
    currentKb >= 1024
      ? `${(currentKb / 1024).toFixed(2)} MB`
      : `${currentKb.toFixed(1)} KB`;

  const passed = currentKb <= 200.5;

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 24,
        backgroundColor: '#FFFFFF',
        border: `1.5px solid ${passed ? '#86EFAC' : '#E4E7EC'}`,
        borderRadius: 16,
        padding: '22px 28px',
        boxShadow: '0 8px 28px rgba(17,24,39,0.05)',
      }}
    >
      <div>
        <div style={{ fontSize: 16, color: '#6B7280', fontWeight: 500 }}>
          Measured Output Bytes
        </div>
        <div
          style={{
            fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
            fontVariantNumeric: 'tabular-nums',
            fontSize: 48,
            fontWeight: 700,
            color: passed ? '#16A34A' : '#111827',
            lineHeight: 1.1,
            marginTop: 6,
          }}
        >
          {displayStr}
        </div>
      </div>

      <div style={{ textAlign: 'right' }}>
        <div style={{ fontSize: 15, color: '#6B7280' }}>Portal Ceiling</div>
        <div
          style={{
            fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
            fontVariantNumeric: 'tabular-nums',
            fontSize: 22,
            fontWeight: 600,
            color: '#111827',
            marginTop: 4,
          }}
        >
          {targetLabel}
        </div>
        <div
          style={{
            fontSize: 15,
            fontWeight: 600,
            color: passed ? '#16A34A' : '#1D4ED8',
            marginTop: 6,
          }}
        >
          {passed ? 'Target ceiling passed' : 'Binary-searching DPI…'}
        </div>
      </div>
    </div>
  );
};

export const RealPdfSplitCompare: React.FC<{
  comparePair: RealPdfComparePair;
  sweepStartFrame?: number;
  sweepEndFrame?: number;
  width?: number;
  height?: number;
  showZoomLoupe?: boolean;
}> = ({
  comparePair,
  sweepStartFrame = 18,
  sweepEndFrame = 155,
  width = 760,
  height = 820,
  showZoomLoupe = true,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Sweep smoothly from 82% -> 20% -> 54% to reveal both before & after across page
  const splitPct = interpolate(
    frame,
    [
      0,
      sweepStartFrame,
      sweepStartFrame + (sweepEndFrame - sweepStartFrame) * 0.45,
      sweepEndFrame,
    ],
    [82, 82, 18, 52],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    }
  );

  const loupeScale = spring({
    frame: Math.max(0, frame - 24),
    fps,
    config: { damping: 16, stiffness: 110 },
  });

  const beforeUrl = resolveMediaSrc(comparePair.originalSrc);
  const afterUrl = resolveMediaSrc(comparePair.compressedSrc);

  return (
    <div style={{ position: 'relative', width, height }}>
      {/* Main Real PDF Compare Frame */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          borderRadius: 18,
          overflow: 'hidden',
          border: '1px solid #D0D5DD',
          backgroundColor: '#FFFFFF',
          boxShadow: '0 18px 48px rgba(17,24,39,0.09)',
        }}
      >
        {/* Top Real Document Telemetry Strip */}
        <div
          style={{
            height: 54,
            borderBottom: '1px solid #E4E7EC',
            backgroundColor: '#F9FAFB',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 22px',
            fontSize: 16,
          }}
        >
          <span
            style={{
              fontWeight: 600,
              color: '#111827',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: '55%',
            }}
          >
            {comparePair.title}
          </span>
          <span
            style={{
              fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
              fontVariantNumeric: 'tabular-nums',
              color: '#16A34A',
              fontWeight: 600,
            }}
          >
            {comparePair.originalSizeLabel} → {comparePair.compressedSizeLabel}
          </span>
        </div>

        {/* Stacked Pixel-Aligned Real PDF Pages */}
        <div
          style={{
            position: 'relative',
            width: '100%',
            height: height - 54,
            backgroundColor: '#FFFFFF',
            overflow: 'hidden',
          }}
        >
          {/* Layer 1: Compressed Output */}
          <Img
            src={afterUrl}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              objectPosition: 'top center',
            }}
          />

          {/* Layer 2: Original PDF clipped cleanly on left of divider */}
          <Img
            src={beforeUrl}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              objectPosition: 'top center',
              clipPath: `inset(0 ${100 - splitPct}% 0 0)`,
            }}
          />

          {/* Caliper Split Line & Handle */}
          <div
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: `${splitPct}%`,
              width: 3,
              backgroundColor: '#1D4ED8',
              boxShadow: '0 0 0 1px rgba(255,255,255,0.8)',
              transform: 'translateX(-1.5px)',
            }}
          >
            <div
              style={{
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                width: 44,
                height: 44,
                borderRadius: 999,
                backgroundColor: '#1D4ED8',
                border: '3px solid #FFFFFF',
                boxShadow: '0 6px 18px rgba(29,78,216,0.35)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#FFFFFF',
                fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                fontSize: 15,
                fontWeight: 700,
              }}
            >
              ‹›
            </div>
          </div>

          {/* Bottom Corner Before / After Readouts */}
          <div
            style={{
              position: 'absolute',
              bottom: 18,
              left: 18,
              backgroundColor: 'rgba(17,24,39,0.88)',
              color: '#FFFFFF',
              padding: '8px 14px',
              borderRadius: 10,
              fontSize: 15,
              fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            Original · {comparePair.originalSizeLabel}
          </div>

          <div
            style={{
              position: 'absolute',
              bottom: 18,
              right: 18,
              backgroundColor: 'rgba(22,163,74,0.94)',
              color: '#FFFFFF',
              padding: '8px 14px',
              borderRadius: 10,
              fontSize: 15,
              fontWeight: 600,
              fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {comparePair.codecLabel} · {comparePair.compressedSizeLabel}
          </div>
        </div>
      </div>

      {/* 150% Detail Loupe Cutout showing real PDF crisp typography */}
      {showZoomLoupe && (
        <div
          style={{
            position: 'absolute',
            right: -18,
            top: 124,
            width: 256,
            borderRadius: 14,
            border: '2px solid #1D4ED8',
            backgroundColor: '#FFFFFF',
            boxShadow: '0 20px 44px rgba(17,24,39,0.16)',
            overflow: 'hidden',
            transform: `scale(${loupeScale})`,
            transformOrigin: 'top right',
          }}
        >
          <div
            style={{
              padding: '8px 14px',
              backgroundColor: '#EFF6FF',
              borderBottom: '1px solid #BFDBFE',
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 13,
              fontWeight: 700,
              color: '#1D4ED8',
              fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
            }}
          >
            <span>150% OUTPUT ZOOM</span>
            <span>{comparePair.targetLabel}</span>
          </div>
          <div
            style={{
              width: '100%',
              height: 188,
              overflow: 'hidden',
              position: 'relative',
              backgroundColor: '#FFFFFF',
            }}
          >
            <Img
              src={afterUrl}
              style={{
                position: 'absolute',
                width: '215%',
                maxWidth: 'none',
                left: '-52%',
                top: '-74%',
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};

export const RealPdfSideBySideZoom: React.FC<{
  comparePair: RealPdfComparePair;
  zoomFactor?: number;
}> = ({ comparePair, zoomFactor = 1 }) => {
  const frame = useCurrentFrame();
  const scrollOffset = interpolate(frame, [40, 260], [0, -18], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const beforeUrl = resolveMediaSrc(comparePair.originalSrc);
  const afterUrl = resolveMediaSrc(comparePair.compressedSrc);

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gap: 28,
        width: '100%',
      }}
    >
      {/* Left: Original */}
      <div
        style={{
          backgroundColor: '#FFFFFF',
          border: '1px solid #D0D5DD',
          borderRadius: 16,
          overflow: 'hidden',
          boxShadow: '0 10px 30px rgba(17,24,39,0.06)',
        }}
      >
        <div
          style={{
            padding: '14px 20px',
            borderBottom: '1px solid #E4E7EC',
            backgroundColor: '#F9FAFB',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span style={{ fontSize: 18, fontWeight: 600, color: '#111827' }}>
            Original Input PDF
          </span>
          <span
            style={{
              fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
              fontVariantNumeric: 'tabular-nums',
              fontSize: 18,
              fontWeight: 600,
              color: '#4B5563',
            }}
          >
            {comparePair.originalSizeLabel}
          </span>
        </div>
        <div style={{ height: 590, overflow: 'hidden', position: 'relative' }}>
          <Img
            src={beforeUrl}
            style={{
              width: `${100 * zoomFactor}%`,
              maxWidth: 'none',
              transform: `translate(${zoomFactor > 1 ? '-12%' : '0'}, ${scrollOffset}%)`,
            }}
          />
        </div>
      </div>

      {/* Right: Compressed */}
      <div
        style={{
          backgroundColor: '#FFFFFF',
          border: '1.5px solid #16A34A',
          borderRadius: 16,
          overflow: 'hidden',
          boxShadow: '0 10px 30px rgba(22,163,74,0.1)',
        }}
      >
        <div
          style={{
            padding: '14px 20px',
            borderBottom: '1px solid #DCFCE7',
            backgroundColor: '#F0FDF4',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span style={{ fontSize: 18, fontWeight: 700, color: '#111827' }}>
            Compressed ({comparePair.codecLabel})
          </span>
          <span
            style={{
              fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
              fontVariantNumeric: 'tabular-nums',
              fontSize: 18,
              fontWeight: 700,
              color: '#16A34A',
            }}
          >
            {comparePair.compressedSizeLabel} ({comparePair.reductionLabel})
          </span>
        </div>
        <div style={{ height: 590, overflow: 'hidden', position: 'relative' }}>
          <Img
            src={afterUrl}
            style={{
              width: `${100 * zoomFactor}%`,
              maxWidth: 'none',
              transform: `translate(${zoomFactor > 1 ? '-12%' : '0'}, ${scrollOffset}%)`,
            }}
          />
        </div>
      </div>
    </div>
  );
};

export const CaptionOverlay: React.FC<{
  text: string | null;
}> = ({ text }) => {
  if (!text) return null;

  return (
    <div
      style={{
        position: 'absolute',
        bottom: 34,
        left: 0,
        right: 0,
        display: 'flex',
        justifyContent: 'center',
        padding: '0 80px',
        zIndex: 40,
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          backgroundColor: 'rgba(17, 24, 39, 0.90)',
          color: '#FFFFFF',
          padding: '14px 28px',
          borderRadius: 12,
          fontSize: 23,
          lineHeight: 1.35,
          fontWeight: 500,
          textAlign: 'center',
          maxWidth: 1220,
          boxShadow: '0 10px 30px rgba(0, 0, 0, 0.22)',
          border: '1px solid rgba(255, 255, 255, 0.14)',
        }}
      >
        {text}
      </div>
    </div>
  );
};
