# Security Policy

## Architecture Guarantee

PressFit is a client-side static web application:

- PDF documents are parsed, rendered, encoded, and saved strictly inside browser memory.
- No user documents, filenames, or extracted text are transmitted to external servers.
- Production container builds (`Dockerfile` + `nginx.conf`) include hardened HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`).

## Reporting a Vulnerability

If you discover a security issue in PressFit or its dependencies:

1. Avoid opening a public issue containing exploit details.
2. Report the finding privately to the repository maintainers with reproduction steps, affected files, and impact assessment.
3. Maintainers will acknowledge receipt within 48 hours and coordinate a fix and release advisory.
