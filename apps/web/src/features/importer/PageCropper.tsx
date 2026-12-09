import * as React from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import type { BoundingBox } from '@quizpilot/shared';
import {
  ChevronLeft,
  ChevronRight,
  Crop,
  ImagePlus,
  Loader2,
  RotateCcw,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Alert, Badge, Button } from '../../components/ui/index.js';
import { importerApi } from './api.js';
import type { ImportWorkerClient } from './workerClient.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface LocalSourceFileContext {
  id: string;
  filename: string;
  mimeType: string;
  pageCount: number | null;
  buffer: ArrayBuffer;
}

export interface PageCropperProps {
  batchId: string;
  sourceFile: LocalSourceFileContext | null;
  workerClient: ImportWorkerClient;
  initialPage: number;
  cropAssetKey: string | null;
  cropBbox: BoundingBox | null;
  onCropAttached: (assetKey: string, bbox: BoundingBox) => void;
  onCropCleared: () => void;
}

interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function PageCropper({
  batchId,
  sourceFile,
  workerClient,
  initialPage,
  cropAssetKey,
  cropBbox,
  onCropAttached,
  onCropCleared,
}: PageCropperProps): React.ReactElement {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const pageBlobCacheRef = React.useRef<Map<string, Blob>>(new Map());
  const dragStartRef = React.useRef<{ x: number; y: number } | null>(null);

  const [viewingPage, setViewingPage] = React.useState(Math.max(1, initialPage));
  const [rendering, setRendering] = React.useState(false);
  const [uploadingCrop, setUploadingCrop] = React.useState(false);
  const [renderError, setRenderError] = React.useState<string | null>(null);
  const [zoomed, setZoomed] = React.useState(false);
  const [canvasDims, setCanvasDims] = React.useState<{ width: number; height: number } | null>(null);
  const [selection, setSelection] = React.useState<NormalizedRect | null>(null);

  React.useEffect(() => {
    setViewingPage(Math.max(1, initialPage || 1));
    setSelection(null);
  }, [sourceFile?.id, initialPage]);

  const isPdf = sourceFile?.mimeType === 'application/pdf';
  const isImage =
    sourceFile?.mimeType === 'image/png' ||
    sourceFile?.mimeType === 'image/jpeg' ||
    sourceFile?.mimeType === 'image/webp';
  const totalPages = Math.max(1, sourceFile?.pageCount ?? 1);

  React.useEffect(() => {
    if (!sourceFile || (!isPdf && !isImage)) {
      setCanvasDims(null);
      return;
    }

    let cancelled = false;

    const drawBlobToCanvas = async (blob: Blob) => {
      const url = URL.createObjectURL(blob);
      try {
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('Failed to decode page image.'));
          img.src = url;
        });
        if (cancelled || !canvasRef.current) return;
        const canvas = canvasRef.current;
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        setCanvasDims({ width: canvas.width, height: canvas.height });
      } finally {
        URL.revokeObjectURL(url);
      }
    };

    const renderMainThreadPdfFallback = async () => {
      const task = pdfjsLib.getDocument({ data: new Uint8Array(sourceFile.buffer.slice(0)) });
      const doc = await task.promise;
      try {
        const page = await doc.getPage(Math.min(viewingPage, doc.numPages));
        const viewport = page.getViewport({ scale: 2.0 });
        if (cancelled || !canvasRef.current) return;
        const canvas = canvasRef.current;
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        setCanvasDims({ width: canvas.width, height: canvas.height });
      } finally {
        await task.destroy();
      }
    };

    const load = async () => {
      setRendering(true);
      setRenderError(null);
      try {
        if (isImage) {
          const blob = new Blob([sourceFile.buffer], { type: sourceFile.mimeType });
          await drawBlobToCanvas(blob);
          return;
        }

        const cacheKey = `${sourceFile.id}:p${viewingPage}`;
        const cached = pageBlobCacheRef.current.get(cacheKey);
        if (cached) {
          await drawBlobToCanvas(cached);
          return;
        }

        try {
          const rendered = await workerClient.renderPdfPage(
            sourceFile.buffer,
            Math.min(viewingPage, totalPages),
            2.0
          );
          pageBlobCacheRef.current.set(cacheKey, rendered.blob);
          await drawBlobToCanvas(rendered.blob);
        } catch {
          await renderMainThreadPdfFallback();
        }
      } catch (err) {
        if (!cancelled) {
          setRenderError(
            err instanceof Error ? err.message : 'Unable to render source page.'
          );
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [sourceFile, isPdf, isImage, viewingPage, totalPages, workerClient]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(
      0,
      Math.min(canvas.width, ((e.clientX - rect.left) / rect.width) * canvas.width)
    );
    const y = Math.max(
      0,
      Math.min(canvas.height, ((e.clientY - rect.top) / rect.height) * canvas.height)
    );
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canvasDims) return;
    const pt = getCanvasPoint(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = pt;
    setSelection({ x: pt.x, y: pt.y, width: 0, height: 0 });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const pt = getCanvasPoint(e);
    if (!pt) return;
    const x = Math.min(start.x, pt.x);
    const y = Math.min(start.y, pt.y);
    const width = Math.abs(pt.x - start.x);
    const height = Math.abs(pt.y - start.y);
    setSelection({ x, y, width, height });
  };

  const handlePointerUp = () => {
    if (!dragStartRef.current) return;
    dragStartRef.current = null;
    setSelection((prev) =>
      prev && prev.width >= 10 && prev.height >= 10 ? prev : null
    );
  };

  const handleCommitCrop = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !selection || !sourceFile) return;
    const sx = Math.max(0, Math.round(selection.x));
    const sy = Math.max(0, Math.round(selection.y));
    const sw = Math.min(canvas.width - sx, Math.round(selection.width));
    const sh = Math.min(canvas.height - sy, Math.round(selection.height));
    if (sw < 10 || sh < 10) return;

    setUploadingCrop(true);
    setRenderError(null);
    try {
      const off = document.createElement('canvas');
      off.width = sw;
      off.height = sh;
      const ctx = off.getContext('2d');
      if (!ctx) throw new Error('Unable to create crop canvas.');
      ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);

      const blob = await new Promise<Blob>((resolve, reject) => {
        off.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode crop PNG.'))),
          'image/png'
        );
      });

      const uploaded = await importerApi.uploadCrop(
        batchId,
        sourceFile.id,
        blob,
        `crop_p${viewingPage}.png`
      );
      onCropAttached(uploaded.assetKey, {
        x: sx,
        y: sy,
        width: sw,
        height: sh,
        page: viewingPage,
      });
      setSelection(null);
    } catch (err) {
      setRenderError(
        err instanceof Error ? err.message : 'Failed to upload diagram crop.'
      );
    } finally {
      setUploadingCrop(false);
    }
  };

  const handleManualImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !sourceFile) return;
    setUploadingCrop(true);
    setRenderError(null);
    try {
      const uploaded = await importerApi.uploadCrop(
        batchId,
        sourceFile.id,
        file,
        file.name
      );
      onCropAttached(uploaded.assetKey, {
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        page: viewingPage,
      });
    } catch (err) {
      setRenderError(
        err instanceof Error ? err.message : 'Failed to upload diagram image.'
      );
    } finally {
      setUploadingCrop(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2.5">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-900 truncate">
            Source Page &amp; Diagram Cropper
          </p>
          <p className="text-[11px] text-slate-500 truncate">
            {sourceFile ? sourceFile.filename : 'No source file selected'}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {isPdf && totalPages > 1 ? (
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-0.5">
              <button
                type="button"
                aria-label="Previous source page"
                disabled={viewingPage <= 1}
                onClick={() => {
                  setSelection(null);
                  setViewingPage((p) => Math.max(1, p - 1));
                }}
                className="p-1 text-slate-600 hover:text-slate-900 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="text-xs font-medium text-slate-700 tabular-nums px-1">
                p.{viewingPage} / {totalPages}
              </span>
              <button
                type="button"
                aria-label="Next source page"
                disabled={viewingPage >= totalPages}
                onClick={() => {
                  setSelection(null);
                  setViewingPage((p) => Math.min(totalPages, p + 1));
                }}
                className="p-1 text-slate-600 hover:text-slate-900 disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}

          {isPdf || isImage ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setZoomed((z) => !z)}
              title={zoomed ? 'Fit to panel' : 'Zoom 1.5x'}
            >
              {zoomed ? (
                <ZoomOut className="h-3.5 w-3.5" />
              ) : (
                <ZoomIn className="h-3.5 w-3.5" />
              )}
            </Button>
          ) : null}
        </div>
      </div>

      {renderError ? (
        <div className="p-3">
          <Alert variant="error" title="Page Viewer Error">
            {renderError}
          </Alert>
        </div>
      ) : null}

      {isPdf || isImage ? (
        <div className="p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              Drag across the page to crop a diagram, graph, or formula snippet.
            </span>
            {selection && canvasDims ? (
              <div className="flex items-center gap-1.5">
                <Badge variant="indigo" className="tabular-nums">
                  {Math.round(selection.width)} × {Math.round(selection.height)} px
                </Badge>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setSelection(null)}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Clear
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  isLoading={uploadingCrop}
                  onClick={() => void handleCommitCrop()}
                >
                  <Crop className="h-3.5 w-3.5" />
                  Crop &amp; Attach
                </Button>
              </div>
            ) : null}
          </div>

          <div
            className={
              zoomed
                ? 'relative max-h-[540px] overflow-auto rounded-lg border border-slate-200 bg-slate-100'
                : 'relative max-h-[540px] overflow-y-auto rounded-lg border border-slate-200 bg-slate-100'
            }
          >
            {rendering ? (
              <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Rendering page {viewingPage}...
              </div>
            ) : null}

            <div
              className="relative inline-block select-none"
              style={{ width: zoomed ? '150%' : '100%' }}
            >
              <canvas
                ref={canvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                className="block w-full h-auto cursor-crosshair touch-none"
              />
              {selection && canvasDims ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute border-2 border-indigo-600 bg-indigo-500/15 shadow-xs"
                  style={{
                    left: `${(selection.x / canvasDims.width) * 100}%`,
                    top: `${(selection.y / canvasDims.height) * 100}%`,
                    width: `${(selection.width / canvasDims.width) * 100}%`,
                    height: `${(selection.height / canvasDims.height) * 100}%`,
                  }}
                />
              ) : null}
            </div>
          </div>
        </div>
      ) : (
        <div className="p-4 space-y-3">
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-center space-y-2">
            <p className="text-xs font-medium text-slate-700">
              Word (.docx) text and OMML equations are extracted directly from XML.
            </p>
            <p className="text-xs text-slate-500">
              Need to attach a diagram or figure to this question? Upload a PNG, JPEG, or WEBP image directly.
            </p>
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer">
              <ImagePlus className="h-3.5 w-3.5 text-indigo-600" />
              {uploadingCrop ? 'Uploading...' : 'Attach Diagram Image'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                disabled={uploadingCrop || !sourceFile}
                onChange={(e) => void handleManualImageUpload(e)}
              />
            </label>
          </div>
        </div>
      )}

      {cropAssetKey ? (
        <div className="border-t border-slate-200 bg-slate-50/70 px-3.5 py-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Badge variant="success">Attached Diagram</Badge>
              {cropBbox ? (
                <span className="text-[11px] text-slate-500 tabular-nums">
                  p.{cropBbox.page} ({cropBbox.width}×{cropBbox.height})
                </span>
              ) : null}
            </div>
            <Button size="sm" variant="ghost" onClick={onCropCleared}>
              <Trash2 className="h-3.5 w-3.5 text-rose-600" />
              Remove
            </Button>
          </div>
          <img
            src={importerApi.getAssetUrl(cropAssetKey)}
            alt="Cropped question diagram"
            className="max-h-44 rounded-lg border border-slate-200 bg-white object-contain"
          />
        </div>
      ) : null}
    </div>
  );
}
