import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";

const MAX_PAGES = 50;

/**
 * Renders a PDF with pdf.js (loaded only when a PDF is opened), so previews also work on phones whose
 * browsers can't show PDFs inline. Font eval is off: PDFs come from strangers.
 */
const PdfView = ({ data, onError }: { data: Blob; onError: (message: string) => void }) => {
    const box = useRef<HTMLDivElement>(null);
    const [pages, setPages] = useState<{ shown: number; total: number } | null>(null);

    useEffect(() => {
        let cancelled = false;
        let destroy: (() => void) | null = null;
        const el = box.current;
        (async () => {
            try {
                const [pdfjs, worker] = await Promise.all([
                    import("pdfjs-dist"),
                    import("pdfjs-dist/build/pdf.worker.min.js?url"),
                ]);
                pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
                const task = pdfjs.getDocument({ data: new Uint8Array(await data.arrayBuffer()), isEvalSupported: false, enableXfa: false });
                destroy = () => { task.destroy(); };
                const doc = await task.promise;
                if (cancelled || !el) return;
                const total = doc.numPages;
                const shown = Math.min(total, MAX_PAGES);
                setPages({ shown: 0, total });
                const width = el.clientWidth - 16;
                const ratio = Math.min(window.devicePixelRatio || 1, 2);
                for (let n = 1; n <= shown; n++) {
                    const page = await doc.getPage(n);
                    if (cancelled) return;
                    const base = page.getViewport({ scale: 1 });
                    const viewport = page.getViewport({ scale: (width / base.width) * ratio });
                    const canvas = document.createElement("canvas");
                    canvas.width = viewport.width;
                    canvas.height = viewport.height;
                    canvas.style.width = `${viewport.width / ratio}px`;
                    canvas.className = "block mx-auto mb-2 bg-white shadow-sm";
                    el.appendChild(canvas);
                    await page.render({ canvasContext: canvas.getContext("2d")!, viewport }).promise;
                    setPages({ shown: n, total });
                }
            } catch (e) {
                if (!cancelled) onError(`This PDF can't be shown here (${(e as Error).message}). Download it to open it.`);
            }
        })();
        return () => {
            cancelled = true;
            destroy?.();
            el?.replaceChildren();
        };
    }, [data, onError]);

    return (
        <div className="absolute inset-0 overflow-auto p-2">
            {(!pages || pages.shown === 0) && <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>}
            <div ref={box} />
            {pages && pages.total > MAX_PAGES && pages.shown === MAX_PAGES && (
                <p className="text-center text-xs text-muted-foreground py-3">Showing the first {MAX_PAGES} of {pages.total} pages. Download the file to see the rest.</p>
            )}
        </div>
    );
};

export default PdfView;
