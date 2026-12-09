import type { ExtractedQuestionDraft } from '@quizpilot/shared';
import type { ImportWarningCode } from '@quizpilot/shared/parser';
import type {
  ImportWorkerRequest,
  ImportWorkerResponse,
} from '../../workers/importWorker.js';

export interface WorkerProgressEvent {
  fileId: string;
  stage: string;
  progress: number;
  currentPage?: number;
  totalPages?: number;
}

export interface WorkerExtractResult {
  fileId: string;
  detectedMime: string;
  pageCount: number;
  drafts: ExtractedQuestionDraft[];
  warnings: ImportWarningCode[];
  embeddedImageCount?: number;
  usedOcrPages: number[];
}

export interface WorkerRenderPageResult {
  pageNumber: number;
  width: number;
  height: number;
  blob: Blob;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  onProgress?: (event: WorkerProgressEvent) => void;
}

export class ImportWorkerClient {
  private worker: Worker | null = null;
  private pending = new Map<string, PendingRequest>();
  private seq = 0;

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(
        new URL('../../workers/importWorker.ts', import.meta.url),
        { type: 'module' }
      );
      this.worker.addEventListener('message', (event: MessageEvent<ImportWorkerResponse>) => {
        const msg = event.data;
        const req = this.pending.get(msg.requestId);
        if (!req) return;

        if (msg.type === 'progress') {
          req.onProgress?.({
            fileId: msg.fileId,
            stage: msg.stage,
            progress: msg.progress,
            currentPage: msg.currentPage,
            totalPages: msg.totalPages,
          });
          return;
        }

        this.pending.delete(msg.requestId);

        if (msg.type === 'error') {
          req.reject(new Error(msg.message));
          return;
        }

        if (msg.type === 'extract_result') {
          req.resolve({
            fileId: msg.fileId,
            detectedMime: msg.detectedMime,
            pageCount: msg.pageCount,
            drafts: msg.drafts,
            warnings: msg.warnings,
            embeddedImageCount: msg.embeddedImageCount,
            usedOcrPages: msg.usedOcrPages,
          } satisfies WorkerExtractResult);
          return;
        }

        if (msg.type === 'render_page_result') {
          req.resolve({
            pageNumber: msg.pageNumber,
            width: msg.width,
            height: msg.height,
            blob: msg.blob,
          } satisfies WorkerRenderPageResult);
        }
      });

      this.worker.addEventListener('error', (event) => {
        const message = event.message || 'Import Web Worker crashed.';
        for (const [, req] of this.pending) {
          req.reject(new Error(message));
        }
        this.pending.clear();
        this.worker?.terminate();
        this.worker = null;
      });
    }
    return this.worker;
  }

  extractFile(
    params: {
      fileId: string;
      filename: string;
      mimeType: string;
      buffer: ArrayBuffer;
      ocrEnabled: boolean;
      forceOcr?: boolean;
      ocrLanguage: string;
      defaultSubject?: string | null;
      defaultTopic?: string | null;
    },
    onProgress?: (event: WorkerProgressEvent) => void
  ): Promise<WorkerExtractResult> {
    const worker = this.ensureWorker();
    const requestId = `req_${++this.seq}`;
    // Clone buffer so main thread keeps the File/ArrayBuffer intact for interactive page cropping
    const cloned = params.buffer.slice(0);

    return new Promise<WorkerExtractResult>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: resolve as (value: unknown) => void,
        reject,
        onProgress,
      });

      const msg: ImportWorkerRequest = {
        type: 'extract_file',
        requestId,
        fileId: params.fileId,
        filename: params.filename,
        mimeType: params.mimeType,
        buffer: cloned,
        ocrEnabled: params.ocrEnabled,
        forceOcr: params.forceOcr,
        ocrLanguage: params.ocrLanguage,
        defaultSubject: params.defaultSubject,
        defaultTopic: params.defaultTopic,
      };
      worker.postMessage(msg, [cloned]);
    });
  }

  renderPdfPage(
    buffer: ArrayBuffer,
    pageNumber: number,
    scale = 2.0
  ): Promise<WorkerRenderPageResult> {
    const worker = this.ensureWorker();
    const requestId = `req_${++this.seq}`;
    const cloned = buffer.slice(0);

    return new Promise<WorkerRenderPageResult>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });

      const msg: ImportWorkerRequest = {
        type: 'render_pdf_page',
        requestId,
        buffer: cloned,
        pageNumber,
        scale,
      };
      worker.postMessage(msg, [cloned]);
    });
  }

  dispose(): void {
    for (const [, req] of this.pending) {
      req.reject(new Error('Import worker disposed.'));
    }
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }
}
