import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileWarning, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useAdminAuth } from "@/hooks/useAdminAuth";
import { Attachment, PreviewKind, fetchAttachment, formatSize, saveBlob } from "./mailApi";

// pdf.js is large: only loaded the first time someone opens a PDF.
const PdfView = lazy(() => import("./PdfView"));

/** The real format from the first bytes, so a mislabelled file is never rendered as something else. */
const sniff = (b: Uint8Array): { kind: PreviewKind; mime: string } | null => {
    const starts = (...sig: number[]) => sig.every((v, i) => b[i] === v);
    if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return { kind: "pdf", mime: "application/pdf" }; // %PDF-
    if (starts(0x89, 0x50, 0x4e, 0x47)) return { kind: "image", mime: "image/png" };
    if (starts(0xff, 0xd8, 0xff)) return { kind: "image", mime: "image/jpeg" };
    if (starts(0x47, 0x49, 0x46, 0x38)) return { kind: "image", mime: "image/gif" }; // GIF8
    if (starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { kind: "image", mime: "image/webp" }; // RIFF....WEBP
    if (starts(0x42, 0x4d)) return { kind: "image", mime: "image/bmp" };
    return null;
};

interface Props {
    /** Previewable attachments of one message, and which one is open. */
    items: Attachment[];
    index: number | null;
    onIndex: (i: number | null) => void;
}

const MailPreview = ({ items, index, onIndex }: Props) => {
    const { token } = useAdminAuth();
    const current = index !== null ? items[index] : null;
    const [state, setState] = useState<{ id: string; url: string; kind: PreviewKind; blob: Blob } | { id: string; error: string } | null>(null);

    useEffect(() => {
        if (!current) return;
        let url: string | null = null;
        let cancelled = false;
        setState(null);
        fetchAttachment(token, current)
            .then(async (blob) => {
                const real = sniff(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));
                if (cancelled) return;
                if (!real) return setState({ id: current.id, error: "This file can't be previewed. Download it to open it." });
                const typed = new Blob([blob], { type: real.mime });
                url = URL.createObjectURL(typed);
                setState({ id: current.id, url, kind: real.kind, blob: typed });
            })
            .catch((e) => { if (!cancelled) setState({ id: current.id, error: (e as Error).message }); });
        return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
    }, [current, token]);

    // Arrow keys move between files.
    useEffect(() => {
        if (index === null || items.length < 2) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "ArrowRight") onIndex((index + 1) % items.length);
            if (e.key === "ArrowLeft") onIndex((index - 1 + items.length) % items.length);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [index, items.length, onIndex]);

    const [pdfError, setPdfError] = useState<string | null>(null);
    const onPdfError = useCallback((m: string) => setPdfError(m), []);
    useEffect(() => setPdfError(null), [current]);
    const ready = state && "url" in state && state.id === current?.id ? state : null;
    const failed = (state && "error" in state && state.id === current?.id ? state.error : null) ?? (ready ? pdfError : null);

    const download = async () => {
        if (!current) return;
        if (ready) return saveBlob(ready.blob, current.filename);
        try { saveBlob(await fetchAttachment(token, current), current.filename); } catch { /* shown in the dialog */ }
    };

    return (
        <Dialog open={!!current} onOpenChange={(o) => !o && onIndex(null)}>
            <DialogContent className="mail-ui max-w-5xl w-[calc(100vw-1rem)] h-[92vh] flex flex-col gap-3 p-3 sm:p-4">
                <DialogHeader className="flex-row items-center gap-2 space-y-0 pr-8 text-left">
                    <div className="flex-1 min-w-0">
                        <DialogTitle className="truncate text-base">{current?.filename}</DialogTitle>
                        <DialogDescription>
                            {current && formatSize(current.size)}{items.length > 1 && index !== null && ` · ${index + 1} of ${items.length}`}
                        </DialogDescription>
                    </div>
                    {ready?.kind === "pdf" && (
                        <Button variant="outline" size="sm" onClick={() => window.open(ready.url, "_blank", "noopener")}>
                            <ExternalLink className="w-4 h-4" /> <span className="hidden sm:inline">New tab</span>
                        </Button>
                    )}
                    <Button size="sm" onClick={download}><Download className="w-4 h-4" /> <span className="hidden sm:inline">Download</span></Button>
                </DialogHeader>

                <div className="relative flex-1 min-h-0 rounded-md bg-gray-100 overflow-hidden flex items-center justify-center">
                    {!ready && !failed && <Loader2 className="w-8 h-8 animate-spin text-primary" />}
                    {failed && (
                        <div className="flex flex-col items-center gap-3 text-center p-6">
                            <FileWarning className="w-10 h-10 text-muted-foreground" />
                            <p className="text-sm text-muted-foreground max-w-sm">{failed}</p>
                            <Button variant="outline" onClick={download}><Download className="w-4 h-4" /> Download</Button>
                        </div>
                    )}
                    {ready?.kind === "image" && <img src={ready.url} alt={current?.filename} className="max-w-full max-h-full object-contain" />}
                    {ready?.kind === "pdf" && !pdfError && (
                        <Suspense fallback={<Loader2 className="w-8 h-8 animate-spin text-primary" />}>
                            <PdfView key={ready.id} data={ready.blob} onError={onPdfError} />
                        </Suspense>
                    )}

                    {items.length > 1 && index !== null && (
                        <>
                            <Button variant="secondary" size="icon" aria-label="Previous file" className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full shadow"
                                onClick={() => onIndex((index - 1 + items.length) % items.length)}><ChevronLeft className="w-5 h-5" /></Button>
                            <Button variant="secondary" size="icon" aria-label="Next file" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full shadow"
                                onClick={() => onIndex((index + 1) % items.length)}><ChevronRight className="w-5 h-5" /></Button>
                        </>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    );
};

export default MailPreview;
