# PressFit

**Browser-local exact target-size PDF compressor for scanned documents.**

PressFit turns bulky multi-megabyte scanned PDFs (1.8 MB, 4 MB, 10 MB+) into crisp, legible PDFs that fit strictly under hard portal upload ceilings such as **200 KB** or **100 KB**—while preserving light-gray table borders, diagram boxes, and small numerals. Everything runs 100% locally in your browser; files are never uploaded to a server.

## Key Capabilities

- **Exact Byte-Ceiling Binary Search**: Searches a 21-step DPI ladder and codec pipeline against the real assembled PDF byte length until the highest readable resolution fits strictly under your target ceiling.
- **Adaptive Multi-Codec Routing**:
  - **Vector Text Preservation**: Keeps native selectable text at infinite sharpness while downscaling only heavy embedded JPEG images.
  - **ITU-T T.6 (CCITT Group 4) 1-Bit**: Custom lossless T.6 encoder with ink-immune paper background estimation, directional table-border ridge detection, corner sealing, and isolated 1-pixel despeckling.
  - **2-Bit Anti-Aliased Grayscale Flate**: Preserves soft shaded headers, table grids, and smooth typography when the per-page budget allows.
  - **16-Color Indexed Flate & Sharpened JPEG**: Retains colored stamps, charts, and photographs cleanly.
- **Stage-Aware Live Progress**: Determinate progress bar, 4-stage milestone stepper (`Inspect → Render → Fit Size → Finalize`), elapsed timer, browser tab title sync, stale-settings detection, and batch queue progress tracking.
- **Visual Legibility Inspector**: Split-compare slider, side-by-side view, output-only view, and 100%–150% zoom inspection before downloading.

## Local Development

```bash
# Install dependencies
npm ci

# Start local dev server on http://localhost:3000
npm run dev

# Run TypeScript typecheck
npm run typecheck

# Run unit tests (formatters, solver, CCITT G4 encoder, progress helpers)
npm run test

# Run full CI verification gate (typecheck + unit tests + production build)
npm run check
```

## Production Container Deployment

```bash
# Build production container (runs npm run check during multi-stage build)
docker build -t pressfit:latest .

# Run locally on port 8080
docker run --rm -p 8080:8080 pressfit:latest
```

Health check endpoint: `GET /healthz` → `200 ok`.

## CI/CD Pipelines

- **CI (`.github/workflows/ci.yml`)**: Runs on every push to `main` and pull request — executes `npm run typecheck`, `npm run test`, `npm run build`, bundle size reporting, and Docker image build verification.
- **CD (`.github/workflows/deploy.yml`)**: Runs the full `npm run check` gate on `main` and deploys the static production bundle to GitHub Pages.
- **Dependabot (`.github/dependabot.yml`)**: Weekly automated npm and GitHub Actions security updates.

## Privacy & Security

All PDF parsing (`pdfjs-dist`), pixel processing, ITU-T T.6 encoding, and PDF assembly (`pdf-lib`) execute exclusively inside the user's browser tab. Zero document bytes leave the device. See [SECURITY.md](./SECURITY.md) for disclosure guidelines.

## License

Released under the [MIT License](./LICENSE).
