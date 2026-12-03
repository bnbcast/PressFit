interface GuideViewProps {
  onReturnToWorkspace: () => void;
}

export function GuideView({ onReturnToWorkspace }: GuideViewProps) {
  return (
    <section aria-label="How exact target-size PDF compression works" className="space-y-6">
      <div className="rounded-xl border border-[#E4E7EC] bg-white p-6 sm:p-8">
        <div className="max-w-3xl space-y-6">
          <div className="space-y-2">
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#111827] text-balance">
              How PressDocumentFit hits exact KB limits without destroying legibility
            </h1>
            <p className="text-sm leading-relaxed text-[#4B5563]">
              Most PDF compressors only strip document metadata or apply a blind quality
              preset, leaving a 1.8 MB flatbed scan stuck at 1.4 MB—or turning text into
              unreadable blocks. PressDocumentFit solves both resolution and quantization together.
            </p>
          </div>

          <div className="divide-y divide-[#ECEEF2] border-t border-[#ECEEF2]">
            <article className="py-5">
              <h2 className="font-display text-base font-semibold text-[#111827]">
                01. Vector text preservation first
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[#4B5563]">
                When a PDF already contains selectable vector text and diagrams, PressDocumentFit
                first compresses object streams and downscales only embedded raster images
                in-place—leaving all typography sharp at infinite resolution if it fits your
                target.
              </p>
            </article>

            <article className="py-5">
              <h2 className="font-display text-base font-semibold text-[#111827]">
                02. True 1-bit CCITT Group 4 &amp; 16-color indexed document codecs
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[#4B5563]">
                JPEG turns 10–20 page scanned documents into blurry 40 DPI blocks at 200 KB.
                In <strong className="font-semibold text-[#111827]">Auto</strong> or{' '}
                <strong className="font-semibold text-[#111827]">Crisp B&amp;W</strong>{' '}
                mode, PressDocumentFit uses adaptive local thresholding with native ITU-T T.6 CCITT
                Group 4 (1-bit) and 16-color indexed Flate encoding—delivering 2.5× to 3.5×
                higher pixel resolution with zero JPEG ringing around small text.
              </p>
            </article>

            <article className="py-5">
              <h2 className="font-display text-base font-semibold text-[#111827]">
                03. Physical page dimensions and local privacy
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[#4B5563]">
                Every output page preserves the exact original PDF point width and height
                (A4, Letter, Legal) so printing and portal parsers behave identically. All
                rendering, adaptive binarization, and PDF assembly execute inside your
                browser tab with zero server uploads.
              </p>
            </article>
          </div>

          <div>
            <button
              type="button"
              onClick={onReturnToWorkspace}
              className="inline-flex min-h-[42px] items-center rounded-lg bg-[#1D4ED8] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
            >
              Return to Workspace
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
