const LEGACY_TITLE = 'PressDocumentFit — Exact Target-Size PDF Compressor';
const APP_TITLE = 'PressDocumentFit PDF Compressor';

try {
  const titleDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'title');

  if (titleDescriptor?.get && titleDescriptor.set) {
    Object.defineProperty(document, 'title', {
      configurable: true,
      get() {
        return titleDescriptor.get!.call(document);
      },
      set(title: string) {
        titleDescriptor.set!.call(document, title === LEGACY_TITLE ? APP_TITLE : title);
      },
    });
  }
} catch {
  // Ignore environments where document.title cannot be redefined
}
