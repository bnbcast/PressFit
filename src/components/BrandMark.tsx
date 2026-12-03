interface BrandMarkProps {
  className?: string;
}

/**
 * Geometric PressDocumentFit mark: crisp folded document sheet with
 * precision inward compression calipers in cobalt blue (#1D4ED8).
 */
export function BrandMark({ className = 'h-6 w-6' }: BrandMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {/* Crisp document silhouette */}
      <path
        d="M7 4.5h11.5L25 11v16.5a1.5 1.5 0 0 1-1.5 1.5h-16A1.5 1.5 0 0 1 6 27.5V6A1.5 1.5 0 0 1 7.5 4.5Z"
        fill="#FFFFFF"
        stroke="#111827"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      {/* Folded corner */}
      <path
        d="M18.5 4.5V11H25"
        fill="#EFF6FF"
        stroke="#111827"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      {/* Document text lines */}
      <path
        d="M10.25 14.5h7.5M10.25 18.5h11.5"
        stroke="#94A3B8"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      {/* Precision inward fit calipers */}
      <path
        d="M10.5 23.25h4.25m0 0-1.6-1.6m1.6 1.6-1.6 1.6M21.5 23.25h-4.25m0 0 1.6-1.6m-1.6 1.6 1.6 1.6"
        stroke="#1D4ED8"
        strokeWidth="1.95"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
