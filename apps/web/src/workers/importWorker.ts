import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import mammoth from 'mammoth';
import { createWorker, OEM } from 'tesseract.js';
import type { ExtractedQuestionDraft } from '@quizpilot/shared';
import {
  extractDocxXmlText,
  parseExamDocument,
  pdfJsItemsToLayoutItems,
  reconstructPdfReadingOrder,
  validateMagicBytes,
  type ImportWarningCode,
  type ParsePageInput,
} from '@quizpilot/shared/parser';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractFileRequest {
  type: 'extract_file';
  requestId: string;
  fileId: string;
  filename: string;
  mimeType: string;
  buffer: ArrayBuffer;
  ocrEnabled: boolean;
  forceOcr?: boolean;
  ocrLanguage: string;
  defaultSubject?: string | null;
  defaultTopic?: string | null;
}

export interface RenderPdfPageRequest {
  type: 'render_pdf_page';
  requestId: string;
  buffer: ArrayBuffer;
  pageNumber: number;
  scale?: number;
}

export type ImportWorkerRequest = ExtractFileRequest | RenderPdfPageRequest;

export type ImportWorkerResponse =
  | {
      type: 'progress';
      requestId: string;
      fileId: string;
      stage: string;
      progress: number;
      currentPage?: number;
      totalPages?: number;
    }
  | {
      type: 'extract_result';
      requestId: string;
      fileId: string;
      detectedMime: string;
      pageCount: number;
      drafts: ExtractedQuestionDraft[];
      warnings: ImportWarningCode[];
      embeddedImageCount?: number;
      usedOcrPages: number[];
    }
  | {
      type: 'render_page_result';
      requestId: string;
      pageNumber: number;
      width: number;
      height: number;
      blob: Blob;
    }
  | {
      type: 'error';
      requestId: string;
      fileId?: string;
      code: string;
      message: string;
    };

interface WorkerGlobalLike {
  postMessage: (message: ImportWorkerResponse, transfer?: Transferable[]) => void;
  addEventListener: (
    type: 'message',
    listener: (event: MessageEvent<ImportWorkerRequest>) => void
  ) => void;
}

const workerScope = self as unknown as WorkerGlobalLike;

function emitProgress(
  requestId: string,
  fileId: string,
  stage: string,
  progress: number,
  currentPage?: number,
  totalPages?: number
): void {
  workerScope.postMessage({
    type: 'progress',
    requestId,
    fileId,
    stage,
    progress: Math.max(0, Math.min(100, Math.round(progress))),
    currentPage,
    totalPages,
  });
}

/**
 * Minimal browser-native ZIP entry reader for extracting `word/document.xml`
 * from `.docx` files using Central Directory headers and Web Streams `DecompressionStream`.
 */
async function readZipEntryText(
  buffer: ArrayBuffer,
  entryName: string
): Promise<string | null> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const minOffset = Math.max(0, bytes.length - 65557);

  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return null;

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');

  for (let idx = 0; idx < totalEntries && cdOffset + 46 <= bytes.length; idx++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const compressionMethod = view.getUint16(cdOffset + 10, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const fileNameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);

    const nameBytes = bytes.subarray(cdOffset + 46, cdOffset + 46 + fileNameLen);
    const name = decoder.decode(nameBytes);

    if (name === entryName) {
      if (localHeaderOffset + 30 > bytes.length) return null;
      if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) return null;
      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const compressed = bytes.slice(dataStart, dataStart + compressedSize);

      if (compressionMethod === 0) {
        return decoder.decode(compressed);
      }
      if (compressionMethod === 8 && typeof DecompressionStream !== 'undefined') {
        const stream = new Blob([compressed])
          .stream()
          .pipeThrough(new DecompressionStream('deflate-raw'));
        return await new Response(stream).text();
      }
      return null;
    }

    cdOffset += 46 + fileNameLen + extraLen + commentLen;
  }

  return null;
}

async function renderPdfPageToBlob(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  scale = 2.0
): Promise<{ blob: Blob; width: number; height: number }> {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new Error('OffscreenCanvas is not supported in this browser worker.');
  }
  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const width = Math.max(1, Math.floor(viewport.width));
  const height = Math.max(1, Math.floor(viewport.height));
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create 2D context on OffscreenCanvas.');
  }

  const renderTask = page.render({
    canvas: canvas as unknown as HTMLCanvasElement,
    canvasContext: ctx as unknown as CanvasRenderingContext2D,
    viewport,
  });
  await renderTask.promise;
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return { blob, width, height };
}

async function handleExtractFile(req: ExtractFileRequest): Promise<void> {
  const bytes = new Uint8Array(req.buffer);
  const validation = validateMagicBytes(bytes, req.mimeType, req.filename);

  if (!validation.ok || !validation.detectedMime) {
    workerScope.postMessage({
      type: 'error',
      requestId: req.requestId,
      fileId: req.fileId,
      code: validation.errorCode ?? 'INVALID_FILE',
      message: validation.errorMessage ?? 'File validation failed.',
    });
    return;
  }

  const detectedMime = validation.detectedMime;
  emitProgress(req.requestId, req.fileId, 'Validated file signature', 10);

  // -------------------------------------------------------------------------
  // 1. PDF Extraction (PDF.js coordinates + optional Tesseract OCR fallback)
  // -------------------------------------------------------------------------
  if (detectedMime === 'application/pdf') {
    const loadingTask = pdfjsLib.getDocument({
      data: bytes,
      disableFontFace: true,
      isOffscreenCanvasSupported: typeof OffscreenCanvas !== 'undefined',
    });
    const pdfDoc = await loadingTask.promise;
    const totalPages = pdfDoc.numPages;
    const pages: ParsePageInput[] = [];
    const usedOcrPages: number[] = [];

    let ocrWorker: Awaited<ReturnType<typeof createWorker>> | null = null;

    try {
      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        emitProgress(
          req.requestId,
          req.fileId,
          `Extracting page ${pageNum} of ${totalPages}`,
          10 + (pageNum / totalPages) * 75,
          pageNum,
          totalPages
        );

        const page = await pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale: 1.0 });
        const textContent = await page.getTextContent();
        const layoutItems = pdfJsItemsToLayoutItems(
          textContent.items as ReadonlyArray<{
            str?: string;
            transform?: ReadonlyArray<number>;
            width?: number;
            height?: number;
            hasEOL?: boolean;
          }>
        );

        const selectableChars = layoutItems.reduce(
          (sum, item) => sum + item.str.trim().length,
          0
        );

        const shouldRunOcr =
          req.ocrEnabled && (Boolean(req.forceOcr) || selectableChars < 20);

        if (shouldRunOcr && typeof OffscreenCanvas !== 'undefined') {
          emitProgress(
            req.requestId,
            req.fileId,
            `Running OCR (${req.ocrLanguage}) on page ${pageNum}`,
            10 + (pageNum / totalPages) * 75,
            pageNum,
            totalPages
          );

          if (!ocrWorker) {
            ocrWorker = await createWorker(req.ocrLanguage || 'eng', OEM.LSTM_ONLY, {
              logger: (info) => {
                if (info.status === 'recognizing text') {
                  const base = 10 + ((pageNum - 1) / totalPages) * 75;
                  const slice = (1 / totalPages) * 75;
                  emitProgress(
                    req.requestId,
                    req.fileId,
                    `OCR page ${pageNum} (${Math.round((info.progress ?? 0) * 100)}%)`,
                    base + (info.progress ?? 0) * slice,
                    pageNum,
                    totalPages
                  );
                }
              },
            });
          }

          const { blob } = await renderPdfPageToBlob(pdfDoc, pageNum, 2.0);
          const ocrRes = await ocrWorker.recognize(blob);
          usedOcrPages.push(pageNum);
          pages.push({
            page: pageNum,
            text: ocrRes.data.text ?? '',
            ocrConfidence: ocrRes.data.confidence ?? null,
          });
        } else {
          const layout = reconstructPdfReadingOrder(layoutItems, {
            pageWidth: viewport.width,
            coordinateOrigin: 'pdf_bottom_up',
          });
          pages.push({
            page: pageNum,
            text: layout.text,
            multiColumnUncertain: layout.multiColumnUncertain,
            warnings: layout.multiColumnUncertain ? ['multi_column_uncertain'] : [],
          });
        }
      }
    } finally {
      if (ocrWorker) {
        await ocrWorker.terminate();
      }
      await loadingTask.destroy();
    }

    emitProgress(req.requestId, req.fileId, 'Parsing question boundaries & answer keys', 92);

    const parsed = parseExamDocument({
      sourceFileId: req.fileId,
      pages,
      defaultSubject: req.defaultSubject,
      defaultTopic: req.defaultTopic,
    });

    workerScope.postMessage({
      type: 'extract_result',
      requestId: req.requestId,
      fileId: req.fileId,
      detectedMime,
      pageCount: totalPages,
      drafts: parsed.drafts,
      warnings: parsed.warnings,
      usedOcrPages,
    });
    return;
  }

  // -------------------------------------------------------------------------
  // 2. DOCX Extraction (OMML <m:oMath> XML + Mammoth fallback & image count)
  // -------------------------------------------------------------------------
  if (
    detectedMime ===
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    emitProgress(req.requestId, req.fileId, 'Reading Word XML & OMML equations', 35);

    const [docXml, mammothRaw, mammothHtml] = await Promise.all([
      readZipEntryText(req.buffer, 'word/document.xml'),
      mammoth.extractRawText({ arrayBuffer: req.buffer }).catch(() => ({
        value: '',
        messages: [],
      })),
      mammoth.convertToHtml({ arrayBuffer: req.buffer }).catch(() => ({
        value: '',
        messages: [],
      })),
    ]);

    const imgMatches = mammothHtml.value.match(/<img\b/gi);
    const embeddedImageCount = imgMatches ? imgMatches.length : 0;

    let text = '';
    const extraWarnings: ImportWarningCode[] = [];

    if (docXml) {
      const xmlExtracted = extractDocxXmlText(docXml);
      text = xmlExtracted.text;
      extraWarnings.push(...xmlExtracted.warnings);
    }

    if (!text.trim() && mammothRaw.value.trim()) {
      text = mammothRaw.value;
    }

    emitProgress(req.requestId, req.fileId, 'Parsing questions & answer keys', 80);

    const parsed = parseExamDocument({
      sourceFileId: req.fileId,
      pages: [
        {
          page: 1,
          text,
          warnings: extraWarnings,
        },
      ],
      defaultSubject: req.defaultSubject,
      defaultTopic: req.defaultTopic,
    });

    workerScope.postMessage({
      type: 'extract_result',
      requestId: req.requestId,
      fileId: req.fileId,
      detectedMime,
      pageCount: 1,
      drafts: parsed.drafts,
      warnings: parsed.warnings,
      embeddedImageCount,
      usedOcrPages: [],
    });
    return;
  }

  // -------------------------------------------------------------------------
  // 3. Image Extraction (PNG / JPEG / WEBP via Tesseract.js OCR)
  // -------------------------------------------------------------------------
  if (
    detectedMime === 'image/png' ||
    detectedMime === 'image/jpeg' ||
    detectedMime === 'image/webp'
  ) {
    let ocrText = '';
    let ocrConfidence: number | null = null;
    const usedOcrPages: number[] = [];

    if (req.ocrEnabled) {
      emitProgress(
        req.requestId,
        req.fileId,
        `Running OCR (${req.ocrLanguage})`,
        25,
        1,
        1
      );
      const ocrWorker = await createWorker(req.ocrLanguage || 'eng', OEM.LSTM_ONLY, {
        logger: (info) => {
          if (info.status === 'recognizing text') {
            emitProgress(
              req.requestId,
              req.fileId,
              `OCR recognizing (${Math.round((info.progress ?? 0) * 100)}%)`,
              25 + (info.progress ?? 0) * 60,
              1,
              1
            );
          }
        },
      });
      try {
        const blob = new Blob([bytes], { type: detectedMime });
        const ocrRes = await ocrWorker.recognize(blob);
        ocrText = ocrRes.data.text ?? '';
        ocrConfidence = ocrRes.data.confidence ?? null;
        usedOcrPages.push(1);
      } finally {
        await ocrWorker.terminate();
      }
    }

    const parsed = parseExamDocument({
      sourceFileId: req.fileId,
      pages: [
        {
          page: 1,
          text: ocrText,
          ocrConfidence,
        },
      ],
      defaultSubject: req.defaultSubject,
      defaultTopic: req.defaultTopic,
    });

    const drafts: ExtractedQuestionDraft[] =
      parsed.drafts.length > 0
        ? parsed.drafts
        : [
            {
              tempId: `${req.fileId}_q1_1`,
              sourceFileId: req.fileId,
              sourcePage: 1,
              groupTempId: null,
              stimulusMd: null,
              cropBbox: null,
              cropAssetKey: null,
              type: 'short_answer',
              stemMd:
                ocrText.trim() ||
                (req.ocrEnabled
                  ? 'OCR did not detect numbered questions. Edit this question or crop diagram from the viewer.'
                  : 'OCR is disabled for images. Enable OCR or transcribe this question manually.'),
              options: [],
              answerKey: null,
              shortAnswerRules: null,
              explanationMd: null,
              difficulty: 'medium',
              subject: req.defaultSubject ?? null,
              topic: req.defaultTopic ?? null,
              marks: 1,
              negativeMarks: 0,
              extractionMode: 'exact',
              confidence: 0.45,
              warnings: ['missing_answer_key', 'low_confidence'],
            },
          ];

    const warnings: ImportWarningCode[] =
      parsed.drafts.length > 0
        ? parsed.warnings
        : ['missing_answer_key', 'low_confidence'];

    workerScope.postMessage({
      type: 'extract_result',
      requestId: req.requestId,
      fileId: req.fileId,
      detectedMime,
      pageCount: 1,
      drafts,
      warnings,
      usedOcrPages,
    });
    return;
  }

  workerScope.postMessage({
    type: 'error',
    requestId: req.requestId,
    fileId: req.fileId,
    code: 'UNSUPPORTED_FILE_TYPE',
    message: `Unsupported MIME type: ${detectedMime}`,
  });
}

async function handleRenderPdfPage(req: RenderPdfPageRequest): Promise<void> {
  const bytes = new Uint8Array(req.buffer);
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    disableFontFace: true,
    isOffscreenCanvasSupported: typeof OffscreenCanvas !== 'undefined',
  });
  const pdfDoc = await loadingTask.promise;
  try {
    const rendered = await renderPdfPageToBlob(
      pdfDoc,
      req.pageNumber,
      req.scale ?? 2.0
    );
    workerScope.postMessage({
      type: 'render_page_result',
      requestId: req.requestId,
      pageNumber: req.pageNumber,
      width: rendered.width,
      height: rendered.height,
      blob: rendered.blob,
    });
  } finally {
    await loadingTask.destroy();
  }
}

workerScope.addEventListener('message', (event: MessageEvent<ImportWorkerRequest>) => {
  const payload = event.data;
  if (payload.type === 'extract_file') {
    void handleExtractFile(payload).catch((err: unknown) => {
      const message =
        err instanceof Error ? err.message : 'Unexpected Web Worker extraction error.';
      workerScope.postMessage({
        type: 'error',
        requestId: payload.requestId,
        fileId: payload.fileId,
        code: 'WORKER_EXTRACTION_ERROR',
        message,
      });
    });
  } else if (payload.type === 'render_pdf_page') {
    void handleRenderPdfPage(payload).catch((err: unknown) => {
      const message =
        err instanceof Error ? err.message : 'Failed to render PDF page.';
      workerScope.postMessage({
        type: 'error',
        requestId: payload.requestId,
        code: 'WORKER_RENDER_ERROR',
        message,
      });
    });
  }
});
