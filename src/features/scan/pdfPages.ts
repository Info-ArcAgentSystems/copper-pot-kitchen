/**
 * A PDF receipt as pictures — one per page — for the same scanner a photo goes
 * through.
 *
 * BROWSER ONLY (canvas), like `scaleImage.ts`, and loaded only when a PDF is
 * actually picked: the PDF library is large, and nobody scanning a photo should
 * download it.
 *
 * Paul's supermarket receipts come as PDFs from the shop's app. Rather than a
 * second reading path, each page is drawn to an image at the same size a photo
 * is scaled to, and read exactly as a photo would be. The legacy build is used
 * because it runs on older phone browsers.
 */

import { scaleFor } from '../../scan/pdfScale';

/** A receipt is a page or two; a 40-page file is not a receipt. */
export const MAX_PDF_PAGES = 6;

export const isPdf = (file: File): boolean =>
  file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

export async function pdfToImages(file: File): Promise<{ images: string[]; pageCount: number }> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;

  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const images: string[] = [];
  try {
    const count = Math.min(doc.numPages, MAX_PDF_PAGES);
    for (let n = 1; n <= count; n += 1) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = scaleFor(base.width, base.height);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const context = canvas.getContext('2d');
      if (context === null) throw new Error('This browser could not open the PDF.');
      // White under the page: a transparent PDF background becomes black in a JPEG.
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvas, canvasContext: context, viewport }).promise;
      images.push(canvas.toDataURL('image/jpeg', 0.85));
      page.cleanup();
    }
    return { images, pageCount: doc.numPages };
  } finally {
    await doc.destroy();
  }
}
