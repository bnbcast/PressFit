# Contributing to PressFit

Thank you for contributing to PressFit. Please follow these engineering conventions to keep the compression engine fast, deterministic, and reliable.

## Development Workflow

1. Fork and clone the repository.
2. Install dependencies with `npm ci`.
3. Keep pure compression, binarization, formatting, and progress math decoupled under `src/utils/` with matching `*.test.ts` unit tests using `node:test`.
4. Run the full verification gate before opening a pull request:
   ```bash
   npm run check
   ```

## Pull Request Standards

- Keep changes focused and well-scoped.
- Add or update unit tests for any codec, threshold, or solver changes.
- Verify output legibility (especially light-gray table lines, shaded headers, and 6–8pt numerals) on multi-page documents before submitting.
