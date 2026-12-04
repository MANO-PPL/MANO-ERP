import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { X, ZoomIn, Loader2, RotateCcw } from 'lucide-react';

const OUTPUT_SIZES = [400, 800, 1200];

const clamp = (val, min, max) => Math.min(max, Math.max(min, val));

const toBlobPromise = (canvas, type, quality) =>
    new Promise((resolve) => {
        try {
            canvas.toBlob((blob) => resolve(blob), type, quality);
        } catch {
            resolve(null);
        }
    });

const pickResolution = (maxDim, maxAllowed) => {
    const allowed = OUTPUT_SIZES.filter((sz) => sz <= maxAllowed);
    const fallback = allowed[allowed.length - 1] || maxAllowed;
    return allowed.find((sz) => sz >= maxDim) ?? fallback;
};

/**
 * Pure-Canvas modal whose working document is the padded S x S white square.
 * Renders a single sharp image with a 1:1 cutout window and darkened outer surround
 * so overflowing context remains clearly visible without overlap or blur artifacts.
 */
export default function ImageAdjustModal({
    file,
    initialUrl = null,
    onCancel,
    onApply,
    maxSize = 1200,
    title = 'Image'
}) {
    const maxOutputSize = OUTPUT_SIZES.includes(Number(maxSize)) ? Number(maxSize) : 1200;

    const [ownObjectUrl, setOwnObjectUrl] = useState(null);
    const [naturalSize, setNaturalSize] = useState(null);
    const [zoom, setZoom] = useState(1);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [stagePx, setStagePx] = useState(320);
    const [producing, setProducing] = useState(false);
    const [isPanning, setIsPanning] = useState(false);

    const stageRef = useRef(null);
    const imgRef = useRef(null);
    const dragRef = useRef(null);
    const zoomRef = useRef(1);

    const objectUrl = initialUrl || ownObjectUrl;
    const framePx = Math.max(160, Math.round(stagePx * 0.8));
    const frameOffset = (stagePx - framePx) / 2;

    // Reset state on file change; create an internal object URL only when caller did not provide initialUrl
    useEffect(() => {
        zoomRef.current = 1;
        setNaturalSize(null);
        setZoom(1);
        setPan({ x: 0, y: 0 });
        if (!file || initialUrl) {
            setOwnObjectUrl(null);
            return undefined;
        }
        const url = URL.createObjectURL(file);
        setOwnObjectUrl(url);
        return () => URL.revokeObjectURL(url);
    }, [file, initialUrl]);

    // Measure responsive square stage size accurately
    useEffect(() => {
        const el = stageRef.current;
        if (!el) return undefined;
        const measure = () => {
            if (el.clientWidth > 0) setStagePx(el.clientWidth);
        };
        measure();
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', measure);
            return () => window.removeEventListener('resize', measure);
        }
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, [file]);

    const handleImageLoad = useCallback((e) => {
        const target = e.currentTarget;
        if (target.naturalWidth > 0 && target.naturalHeight > 0) {
            setNaturalSize({ w: target.naturalWidth, h: target.naturalHeight });
        }
    }, []);

    // Single-image geometry relative to the centered 1:1 cutout window
    const stageGeom = useMemo(() => {
        if (!naturalSize) return null;
        const S = Math.max(naturalSize.w, naturalSize.h);
        const padX = (S - naturalSize.w) / 2;
        const padY = (S - naturalSize.h) / 2;
        const fitScale = framePx / S;
        const totalScale = fitScale * zoom;
        const disp = framePx * zoom;
        const maxPan = Math.max(0, (disp - framePx) / 2);
        const clampedPanX = clamp(pan.x, -maxPan, maxPan);
        const clampedPanY = clamp(pan.y, -maxPan, maxPan);
        const sqLeftInFrame = (framePx - disp) / 2 + clampedPanX;
        const sqTopInFrame = (framePx - disp) / 2 + clampedPanY;
        return {
            S,
            padX,
            padY,
            totalScale,
            maxPan,
            clampedPanX,
            clampedPanY,
            sqLeftInFrame,
            sqTopInFrame,
            imgLeft: frameOffset + sqLeftInFrame + padX * totalScale,
            imgTop: frameOffset + sqTopInFrame + padY * totalScale,
            imgW: naturalSize.w * totalScale,
            imgH: naturalSize.h * totalScale
        };
    }, [naturalSize, stagePx, framePx, frameOffset, zoom, pan]);

    const handleZoomChange = useCallback((nextZoom) => {
        const clampedZoom = clamp(nextZoom, 1, 3);
        zoomRef.current = clampedZoom;
        setZoom(clampedZoom);
        if (clampedZoom === 1) {
            setPan({ x: 0, y: 0 });
            return;
        }
        const disp = framePx * clampedZoom;
        const maxPan = Math.max(0, (disp - framePx) / 2);
        setPan((prev) => ({
            x: clamp(prev.x, -maxPan, maxPan),
            y: clamp(prev.y, -maxPan, maxPan)
        }));
    }, [framePx]);

    // Mouse wheel zoom (0.1x per scroll) while cursor is over the stage
    useEffect(() => {
        const el = stageRef.current;
        if (!el || !naturalSize) return undefined;
        const onWheel = (e) => {
            if (producing || e.deltaY === 0) return;
            e.preventDefault();
            e.stopPropagation();
            const delta = e.deltaY < 0 ? 0.1 : -0.1;
            handleZoomChange(Math.round((zoomRef.current + delta) * 10) / 10);
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [naturalSize, producing, handleZoomChange]);

    // Pointer pan handlers (active when zoom > 1)
    const handlePointerDown = (e) => {
        if (zoom <= 1 || !stageGeom || producing) return;
        e.preventDefault();
        stageRef.current?.setPointerCapture?.(e.pointerId);
        setIsPanning(true);
        dragRef.current = {
            pointerId: e.pointerId,
            startClientX: e.clientX,
            startClientY: e.clientY,
            originX: stageGeom.clampedPanX,
            originY: stageGeom.clampedPanY
        };
    };

    const handlePointerMove = (e) => {
        const drag = dragRef.current;
        if (!drag || !stageGeom) return;
        setPan({
            x: clamp(drag.originX + (e.clientX - drag.startClientX), -stageGeom.maxPan, stageGeom.maxPan),
            y: clamp(drag.originY + (e.clientY - drag.startClientY), -stageGeom.maxPan, stageGeom.maxPan)
        });
    };

    const handlePointerUp = (e) => {
        if (!dragRef.current) return;
        try {
            stageRef.current?.releasePointerCapture?.(e.pointerId);
        } catch {
            // Ignore if pointer capture already released
        }
        dragRef.current = null;
        setIsPanning(false);
    };

    // Single-transform export geometry matching the bright 1:1 cutout window
    const exportGeometry = useMemo(() => {
        if (!naturalSize || !stageGeom) return null;
        const { S, padX, padY, sqLeftInFrame, sqTopInFrame, totalScale } = stageGeom;
        const viewSide = S / zoom;
        const viewX = clamp(-sqLeftInFrame / totalScale, 0, S - viewSide);
        const viewY = clamp(-sqTopInFrame / totalScale, 0, S - viewSide);
        const out = pickResolution(viewSide, maxOutputSize);
        const scale = out / viewSide;

        return {
            out,
            srcLabel: zoom > 1
                ? `${Math.round(viewSide)} × ${Math.round(viewSide)}px (${zoom.toFixed(1)}x)`
                : `${S} × ${S}px`,
            dx: (padX - viewX) * scale,
            dy: (padY - viewY) * scale,
            dw: naturalSize.w * scale,
            dh: naturalSize.h * scale
        };
    }, [naturalSize, stageGeom, zoom, maxOutputSize]);

    const handleApply = useCallback(async () => {
        const img = imgRef.current;
        if (!file || !img || !exportGeometry || producing) return;

        setProducing(true);
        try {
            const { out, dx, dy, dw, dh } = exportGeometry;
            const canvas = document.createElement('canvas');
            canvas.width = out;
            canvas.height = out;
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Canvas 2D context unavailable');

            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, out, out);
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, dx, dy, dw, dh);

            let blob = await toBlobPromise(canvas, 'image/webp', 0.85);
            const isWebp = blob?.type === 'image/webp';
            if (!isWebp) blob = await toBlobPromise(canvas, 'image/jpeg', 0.88);
            if (!blob) throw new Error('Failed to export image');

            const baseName = (file.name || 'image').replace(/\.[^/.]+$/, '') || 'image';
            await onApply?.(new File([blob], `${baseName}.${isWebp ? 'webp' : 'jpg'}`, {
                type: isWebp ? 'image/webp' : 'image/jpeg',
                lastModified: Date.now()
            }));
        } finally {
            setProducing(false);
        }
    }, [file, exportGeometry, producing, onApply]);

    // Keyboard shortcuts: Esc = cancel, Enter = apply
    useEffect(() => {
        if (!file) return undefined;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onCancel?.();
            } else if (e.key === 'Enter' && e.target?.tagName !== 'BUTTON') {
                e.preventDefault();
                e.stopPropagation();
                handleApply();
            }
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
    }, [file, onCancel, handleApply]);

    if (!file) return null;

    return (
        <div
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in"
            onClick={onCancel}
            role="dialog"
            aria-modal="true"
            aria-label={title}
        >
            <div
                className="w-full max-w-md rounded-2xl bg-[#161b22] border border-[#30363d] text-gray-100 shadow-2xl overflow-hidden flex flex-col"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="flex items-center justify-between px-4 py-3 border-b border-[#30363d]">
                    <div className="min-w-0">
                        {title && <h3 className="text-sm font-semibold text-white truncate">{title}</h3>}
                        <p className="text-[11px] text-gray-400 truncate">
                            {exportGeometry
                                ? `${exportGeometry.srcLabel} → ${exportGeometry.out} × ${exportGeometry.out}px`
                                : 'Loading image...'}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onCancel}
                        className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                        title="Cancel (Esc)"
                        aria-label="Close modal"
                    >
                        <X size={16} />
                    </button>
                </div>

                {/* Single-Image Cutout Stage & Controls */}
                <div className="p-4 space-y-3">
                    <div
                        ref={stageRef}
                        onPointerDown={handlePointerDown}
                        onPointerMove={handlePointerMove}
                        onPointerUp={handlePointerUp}
                        onPointerCancel={handlePointerUp}
                        className={`relative w-full max-w-[320px] aspect-square mx-auto rounded-xl border border-[#30363d] bg-[#0d1117] overflow-hidden select-none touch-none flex items-center justify-center ${
                            zoom > 1 ? (isPanning ? 'cursor-grabbing' : 'cursor-grab') : ''
                        }`}
                    >
                        {/* White backing strictly inside the 1:1 cutout window */}
                        <div
                            style={{ left: frameOffset, top: frameOffset, width: framePx, height: framePx }}
                            className="absolute bg-white"
                        />

                        {/* Single crisp image spanning across cutout and shaded outer context */}
                        {objectUrl && (
                            <img
                                ref={imgRef}
                                src={objectUrl}
                                alt="Preview"
                                draggable={false}
                                decoding="async"
                                onLoad={handleImageLoad}
                                style={
                                    stageGeom
                                        ? {
                                            position: 'absolute',
                                            left: stageGeom.imgLeft,
                                            top: stageGeom.imgTop,
                                            width: stageGeom.imgW,
                                            height: stageGeom.imgH
                                        }
                                        : { width: framePx, height: framePx, objectFit: 'contain' }
                                }
                                className="z-10 max-w-none max-h-none pointer-events-none select-none"
                            />
                        )}

                        {/* Clean dark shaded mask around the bright 1:1 cutout window */}
                        <div
                            style={{
                                left: frameOffset,
                                top: frameOffset,
                                width: framePx,
                                height: framePx,
                                boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.58)'
                            }}
                            className="absolute z-20 pointer-events-none border border-white/75"
                        >
                            {zoom > 1 && (
                                <>
                                    <div className="absolute inset-x-0 top-1/3 border-t border-white/25" />
                                    <div className="absolute inset-x-0 top-2/3 border-t border-white/25" />
                                    <div className="absolute inset-y-0 left-1/3 border-l border-white/25" />
                                    <div className="absolute inset-y-0 left-2/3 border-l border-white/25" />
                                </>
                            )}
                        </div>
                    </div>

                    {/* Zoom Slider + Reset */}
                    <div className="flex items-center gap-2.5 px-1">
                        <ZoomIn size={14} className="text-gray-300 shrink-0" />
                        <input
                            type="range"
                            min="1"
                            max="3"
                            step="0.01"
                            value={zoom}
                            disabled={!naturalSize}
                            onChange={(e) => handleZoomChange(parseFloat(e.target.value))}
                            className="flex-1 accent-blue-500 cursor-pointer disabled:opacity-40"
                            aria-label="Zoom"
                        />
                        <span className="text-[11px] font-mono w-9 text-right text-gray-300">
                            {zoom.toFixed(1)}x
                        </span>

                        {zoom > 1 && (
                            <button
                                type="button"
                                onClick={() => handleZoomChange(1)}
                                disabled={producing}
                                title="Reset zoom and position"
                                className="p-1.5 rounded-lg border border-[#30363d] bg-[#0d1117] text-gray-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-40"
                            >
                                <RotateCcw size={13} />
                            </button>
                        )}
                    </div>

                    <p className="text-[11px] text-gray-400 text-center">
                        {zoom > 1
                            ? 'Drag image to pan — shaded surround shows full image context'
                            : 'Scroll or slide to zoom in, or click Apply for full white-padded square'}
                    </p>
                </div>

                {/* Footer Actions */}
                <div className="px-4 py-3 border-t border-[#30363d] bg-[#0d1117]/60 flex items-center justify-between gap-2">
                    <button
                        type="button"
                        onClick={onCancel}
                        disabled={producing}
                        className="px-3 py-1.5 rounded-lg border border-[#30363d] text-xs font-medium text-gray-300 hover:text-white hover:bg-white/5 transition-colors cursor-pointer disabled:opacity-50"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        onClick={handleApply}
                        disabled={producing || !exportGeometry}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        {producing && <Loader2 size={13} className="animate-spin" />}
                        <span>Apply</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
