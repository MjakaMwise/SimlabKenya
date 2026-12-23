import { useCallback } from "react";
import { useAdminAuth } from "@/hooks/useAdminAuth";

export interface Mailbox { id: string; localPart: string; address: string; displayName: string; kind: "personal" | "shared"; unread: number }
export interface Addr { address: string; name?: string }
export type Folder = "inbox" | "starred" | "sent" | "archive" | "trash";

export interface ListItem {
    id: string;
    mailboxId: string | null;
    threadId: string;
    folder: Exclude<Folder, "starred">;
    direction: "in" | "out";
    deliveredTo: string;
    fromAddr: string;
    fromName: string | null;
    to: Addr[];
    subject: string;
    snippet: string;
    date: string;
    isRead: boolean;
    starred: boolean;
    hasAttachments: boolean;
    /** Messages in this conversation (in the list view). */
    count?: number;
}

export interface Attachment { id: string; filename: string; mimeType: string; size: number; inline: boolean }

export interface ThreadMessage extends ListItem {
    cc: Addr[];
    bcc: Addr[];
    replyTo: string | null;
    messageId: string | null;
    text: string | null;
    html: string;
    attachments: Attachment[];
    sentBy: string | null;
}

/** Authenticated JSON calls to /api/mail. A 401 signs the person out so they land on the login page. */
export const useMailApi = () => {
    const { token, signOut } = useAdminAuth();
    return useCallback(
        async <T = unknown>(path: string, init: RequestInit = {}): Promise<T> => {
            const isForm = init.body instanceof FormData;
            const res = await fetch(`/api/mail${path}`, {
                ...init,
                headers: { ...(isForm ? {} : { "Content-Type": "application/json" }), Authorization: `Bearer ${token}` },
            });
            if (res.status === 401) { await signOut(); throw new Error("Your session has ended. Please sign in again."); }
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
            return data as T;
        },
        [token, signOut]
    );
};

export const splitAddresses = (raw: string) =>
    [...new Set(raw.split(/[\s,;]+/).map((a) => a.replace(/^.*<([^>]+)>.*$/, "$1").trim().toLowerCase()).filter(Boolean))];

export const formatAddr = (a: Addr) => (a.name ? `${a.name} <${a.address}>` : a.address);

export const formatSize = (n: number) =>
    n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Short date for lists: time today, day and month this year, full date otherwise. */
export const listDate = (iso: string) => {
    const d = new Date(iso);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" });
    if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString("en-KE", { day: "numeric", month: "short" });
    return d.toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" });
};

export const fullDate = (iso: string) =>
    new Date(iso).toLocaleString("en-KE", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

// ── Attachments ──────────────────────────────────────────────────────────────

export type PreviewKind = "pdf" | "image";

// Raster formats only: SVG can carry script, so it is downloaded instead.
const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp" };

/** What a file claims to be (type or extension). Used to offer a preview; the bytes are checked before showing it. */
export const previewKind = (a: Pick<Attachment, "filename" | "mimeType">): PreviewKind | null => {
    const ext = a.filename.split(".").pop()?.toLowerCase() ?? "";
    const mime = a.mimeType.toLowerCase();
    if (mime === "application/pdf" || ext === "pdf") return "pdf";
    if ((mime.startsWith("image/") && mime !== "image/svg+xml") || ext in IMAGE_TYPES) return ext === "svg" ? null : "image";
    return null;
};

/** Fetches an attachment with the session token. */
export const fetchAttachment = async (token: string | null, a: Attachment): Promise<Blob> => {
    const res = await fetch(`/api/mail/attachments/${a.id}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Could not load ${a.filename} (${res.status})`);
    return res.blob();
};

export const saveBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
};
