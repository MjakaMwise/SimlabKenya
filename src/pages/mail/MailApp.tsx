import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
    AlertCircle, Archive, ArrowLeft, Forward, Inbox, Loader2, LogOut, Mail, MailOpen, Menu, Paperclip, PenSquare, RefreshCw,
    Reply, ReplyAll, RotateCcw, Search, Send, Settings, Star, Trash2, User, Users, HelpCircle, LayoutDashboard, ImageOff,
    Download, FileText, Image as ImageIcon,
} from "lucide-react";
import { useAdminAuth } from "@/hooks/useAdminAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { MAIL_BASE, isMailHost } from "@/lib/host";
import logo from "@/assets/logo.jpeg";
import MailCompose, { ComposeDraft } from "./MailCompose";
import MailSettings from "./MailSettings";
import MailPreview from "./MailPreview";
import {
    Attachment, Folder, ListItem, Mailbox, ThreadMessage, fetchAttachment, formatAddr, formatSize, fullDate, listDate, previewKind, saveBlob, useMailApi,
} from "./mailApi";

const FOLDERS: { id: Folder; label: string; icon: typeof Inbox }[] = [
    { id: "inbox", label: "Inbox", icon: Inbox },
    { id: "starred", label: "Starred", icon: Star },
    { id: "sent", label: "Sent", icon: Send },
    { id: "archive", label: "Archive", icon: Archive },
    { id: "trash", label: "Trash", icon: Trash2 },
];

const REMOTE_CONTENT = /(<img[^>]+src\s*=\s*["']?\s*https?:|url\(\s*["']?\s*https?:)/i;

/** A received message's HTML, isolated: no scripts, links open in a new tab, remote images only on request. */
const MessageFrame = ({ html, showImages }: { html: string; showImages: boolean }) => {
    const ref = useRef<HTMLIFrameElement>(null);
    const [height, setHeight] = useState(80);
    const remote = showImages ? " https: http:" : "";
    const doc = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'${remote}; img-src data:${remote}; font-src data:${remote}">
<base target="_blank">
<style>html,body{margin:0;padding:0}body{font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111;overflow-wrap:anywhere}img{max-width:100%;height:auto}pre{white-space:pre-wrap}table{max-width:100%}</style>
${html}`;
    const measure = () => {
        const d = ref.current?.contentDocument;
        if (d?.documentElement) setHeight(Math.min(Math.max(d.documentElement.scrollHeight, 40), 20000) + 4);
    };
    return (
        <iframe
            ref={ref}
            title="Message"
            // allow-same-origin only so the height can be measured; without allow-scripts nothing in the mail can run.
            sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
            srcDoc={doc}
            onLoad={measure}
            style={{ height }}
            className="w-full border-0 bg-white"
        />
    );
};

const MailApp = () => {
    const { user, isFullAdmin, signOut, token } = useAdminAuth();
    const api = useMailApi();
    const { toast } = useToast();
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();

    const box = params.get("box") ?? "all";
    const folder = (params.get("f") as Folder) ?? "inbox";
    const selected = params.get("m");
    const query = params.get("q") ?? "";

    const [domain, setDomain] = useState("");
    const [mailboxes, setMailboxes] = useState<Mailbox[]>([]);
    const [unassigned, setUnassigned] = useState<number | null>(null);
    const [requests, setRequests] = useState(0);
    const [messages, setMessages] = useState<ListItem[]>([]);
    const [more, setMore] = useState(false);
    const [listLoading, setListLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [thread, setThread] = useState<ThreadMessage[] | null>(null);
    const [threadLoading, setThreadLoading] = useState(false);
    const [showImages, setShowImages] = useState(false);
    const [expanded, setExpanded] = useState<Set<string>>(new Set());
    const [search, setSearch] = useState(query);
    const [draft, setDraft] = useState<ComposeDraft | null>(null);
    const [settingsOpen, setSettingsOpen] = useState(() => params.get("settings") === "1");
    const [navOpen, setNavOpen] = useState(false);
    const [preview, setPreview] = useState<{ items: Attachment[]; index: number } | null>(null);
    const pagesLoaded = useRef(1);

    const update = useCallback((next: Record<string, string | null>) => {
        setParams((p) => {
            const n = new URLSearchParams(p);
            for (const [k, v] of Object.entries(next)) if (v === null || v === "") n.delete(k); else n.set(k, v);
            return n;
        });
    }, [setParams]);

    const loadMailboxes = useCallback(async () => {
        const d = await api<{ domain: string; mailboxes: Mailbox[]; unassigned: number | null; requests?: number }>("/mailboxes");
        setDomain(d.domain);
        setMailboxes(d.mailboxes);
        setUnassigned(d.unassigned);
        setRequests(d.requests ?? 0);
    }, [api]);

    const listPath = useCallback((before?: string) => {
        const qs = new URLSearchParams({ mailbox: box, folder });
        if (query) qs.set("q", query);
        if (before) qs.set("before", before);
        return `/messages?${qs}`;
    }, [box, folder, query]);

    const loadList = useCallback(async (quiet = false) => {
        if (!quiet) setListLoading(true);
        try {
            const d = await api<{ messages: ListItem[]; more: boolean }>(listPath());
            setMessages(d.messages);
            setMore(d.more);
            pagesLoaded.current = 1;
            setError(null);
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setListLoading(false);
        }
    }, [api, listPath]);

    const loadMore = async () => {
        const last = messages[messages.length - 1];
        if (!last) return;
        try {
            const d = await api<{ messages: ListItem[]; more: boolean }>(listPath(last.date));
            setMessages((m) => [...m, ...d.messages]);
            setMore(d.more);
            pagesLoaded.current += 1;
        } catch (e) {
            toast({ title: "Could not load more", description: (e as Error).message, variant: "destructive" });
        }
    };

    const refresh = useCallback(async () => {
        await Promise.all([loadMailboxes().catch(() => {}), pagesLoaded.current === 1 ? loadList(true) : Promise.resolve()]);
    }, [loadMailboxes, loadList]);
    // The Refresh button spins while it works, so a click visibly did something.
    const [refreshing, setRefreshing] = useState(false);
    const refreshNow = async () => {
        setRefreshing(true);
        try { await refresh(); } finally { setRefreshing(false); }
    };

    useEffect(() => { loadMailboxes().catch((e) => setError((e as Error).message)); }, [loadMailboxes]);
    useEffect(() => { loadList(); }, [loadList]);
    useEffect(() => { setSearch(query); }, [query]);

    // New mail shows up without a reload.
    useEffect(() => {
        const t = setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 30000);
        return () => clearInterval(t);
    }, [refresh]);

    // Open a conversation.
    useEffect(() => {
        if (!selected) { setThread(null); return; }
        let cancelled = false;
        setThreadLoading(true);
        setShowImages(false);
        api<{ id: string; thread: ThreadMessage[] }>(`/messages/${selected}`)
            .then((d) => {
                if (cancelled) return;
                setThread(d.thread);
                // The opened message and any unread ones start expanded; the rest are one line each.
                setExpanded(new Set(d.thread.filter((t, i) => t.id === d.id || !t.isRead || i === d.thread.length - 1).map((t) => t.id)));
                setMessages((list) => list.map((m) => (m.threadId === d.thread[0]?.threadId ? { ...m, isRead: true } : m)));
                setThread((t) => t && t.map((m) => ({ ...m, isRead: true })));
                loadMailboxes().catch(() => {});
            })
            .catch((e) => { if (!cancelled) { toast({ title: "Could not open message", description: (e as Error).message, variant: "destructive" }); update({ m: null }); } })
            .finally(() => { if (!cancelled) setThreadLoading(false); });
        return () => { cancelled = true; };
    }, [selected, api, toast, update, loadMailboxes]);

    const own = useMemo(() => new Set(mailboxes.map((m) => m.address)), [mailboxes]);
    const mailboxLabel = (id: string | null) => (id ? mailboxes.find((m) => m.id === id)?.address : null) ?? "Unassigned";
    const totalUnread = mailboxes.reduce((n, m) => n + m.unread, 0);
    const current = thread?.find((t) => t.id === selected) ?? thread?.[thread.length - 1];

    const fail = (e: unknown) => toast({ title: "Error", description: e instanceof Error ? e.message : "Something went wrong", variant: "destructive" });

    // ── Actions ──────────────────────────────────────────────────────────────
    const patch = async (id: string, body: Record<string, unknown>) => api(`/messages/${id}`, { method: "PATCH", body: JSON.stringify(body) });

    const moveThread = async (to: "inbox" | "archive" | "trash") => {
        if (!current) return;
        try {
            await patch(current.id, { folder: to, thread: true });
            toast({ title: to === "trash" ? "Moved to trash" : to === "archive" ? "Archived" : "Moved back" });
            setMessages((l) => l.filter((m) => m.threadId !== current.threadId));
            update({ m: null });
            refresh();
        } catch (e) { fail(e); }
    };

    const deleteForever = async () => {
        if (!thread || !window.confirm("Delete this conversation forever? This cannot be undone.")) return;
        try {
            for (const t of thread.filter((x) => x.folder === "trash")) await api(`/messages/${t.id}`, { method: "DELETE" });
            setMessages((l) => l.filter((m) => m.threadId !== thread[0].threadId));
            update({ m: null });
        } catch (e) { fail(e); }
    };

    const emptyTrash = async () => {
        if (!window.confirm("Delete everything in the trash forever?")) return;
        try {
            const r = await api<{ deleted: number }>("/trash/empty", { method: "POST", body: JSON.stringify({ mailbox: box }) });
            toast({ title: `Deleted ${r.deleted} ${r.deleted === 1 ? "message" : "messages"}` });
            update({ m: null });
            loadList();
        } catch (e) { fail(e); }
    };

    const markUnread = async () => {
        if (!current) return;
        try {
            await patch(current.id, { isRead: false });
            update({ m: null });
            loadList(true);
            loadMailboxes();
        } catch (e) { fail(e); }
    };

    // From the list a star covers the whole conversation; inside it, one message.
    const toggleStar = async (item: { id: string; starred: boolean }, thread = false) => {
        // Fill the star at once; put it back if the server says no.
        const set = (starred: boolean) => {
            setMessages((l) => l.map((m) => (m.id === item.id ? { ...m, starred } : m)));
            setThread((t) => t && t.map((m) => (m.id === item.id ? { ...m, starred } : m)));
        };
        set(!item.starred);
        try {
            await patch(item.id, { starred: !item.starred, thread });
        } catch (e) { set(item.starred); fail(e); }
    };

    const assignTo = async (mailboxId: string) => {
        if (!current) return;
        try {
            await patch(current.id, { mailboxId, thread: true });
            toast({ title: `Moved to ${mailboxLabel(mailboxId)}` });
            setMessages((l) => l.filter((m) => m.threadId !== current.threadId));
            update({ m: null });
            refresh();
        } catch (e) { fail(e); }
    };

    const download = async (a: Attachment) => {
        try { saveBlob(await fetchAttachment(token, a), a.filename); } catch (e) { fail(e); }
    };

    // PDFs and pictures open in a preview; other files download.
    const openFile = (a: Attachment, files: Attachment[]) => {
        if (!previewKind(a)) return download(a);
        const items = files.filter((f) => previewKind(f));
        setPreview({ items, index: items.indexOf(a) });
    };

    // ── Reply / forward ──────────────────────────────────────────────────────
    const quote = (t: ThreadMessage) =>
        `\n\nOn ${fullDate(t.date)}, ${formatAddr({ address: t.fromAddr, name: t.fromName ?? undefined })} wrote:\n` +
        (t.text ?? "").trim().split("\n").map((l) => `> ${l}`).join("\n");

    const reSubject = (s: string, prefix: "Re" | "Fwd") => (new RegExp(`^${prefix}:`, "i").test(s.trim()) ? s : `${prefix}: ${s}`);

    const reply = (t: ThreadMessage, all: boolean) => {
        const primary = t.direction === "in" ? [t.replyTo || t.fromAddr] : t.to.map((a) => a.address);
        const others = all
            ? [...t.to, ...t.cc].map((a) => a.address).filter((a) => !own.has(a) && a !== t.deliveredTo && !primary.includes(a))
            : [];
        setDraft({
            mailboxId: t.mailboxId ?? undefined,
            to: primary.join(", "),
            cc: [...new Set(others)].join(", "),
            subject: reSubject(t.subject, "Re"),
            text: quote(t),
            replyTo: t.id,
        });
    };

    const forward = (t: ThreadMessage) => {
        setDraft({
            mailboxId: t.mailboxId ?? undefined,
            subject: reSubject(t.subject, "Fwd"),
            text: `\n\n---------- Forwarded message ----------\nFrom: ${formatAddr({ address: t.fromAddr, name: t.fromName ?? undefined })}\nDate: ${fullDate(t.date)}\nSubject: ${t.subject}\nTo: ${t.to.map(formatAddr).join(", ")}\n\n${(t.text ?? "").trim()}`,
            forwardOf: t.id,
            forwardAttachments: t.attachments,
        });
    };

    const onSent = () => {
        if (selected) {
            api<{ id: string; thread: ThreadMessage[] }>(`/messages/${selected}`).then((d) => setThread(d.thread)).catch(() => {});
        }
        refresh();
    };

    const leave = async () => {
        await signOut();
        navigate(`/admin/login?next=${encodeURIComponent(MAIL_BASE)}`);
    };

    // ── Layout pieces ────────────────────────────────────────────────────────
    const navButton = (active: boolean, onClick: () => void, icon: React.ReactNode, label: string, count?: number | null, title?: string) => (
        <button
            key={label}
            onClick={() => { onClick(); setNavOpen(false); }}
            title={title}
            className={`w-full flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-left transition-colors ${active ? "bg-primary/10 text-primary font-semibold" : "text-gray-700 hover:bg-gray-100"}`}
        >
            {icon}
            <span className="flex-1 truncate">{label}</span>
            {!!count && <span className="text-xs tabular-nums font-semibold">{count}</span>}
        </button>
    );

    const sidebar = (
        <div className="flex flex-col h-full">
            <div className="flex items-center gap-2 px-4 h-14 border-b shrink-0">
                <img src={logo} alt="" className="w-8 h-8 rounded-md object-cover" />
                <span className="font-heading font-bold">SIM-Lab Mail</span>
            </div>
            <div className="p-3">
                <Button className="w-full" onClick={() => { setDraft({}); setNavOpen(false); }} disabled={mailboxes.length === 0}>
                    <PenSquare className="w-4 h-4" /> Compose
                </Button>
                {mailboxes.length === 0 && (
                    <p className="mt-2 text-xs text-muted-foreground">
                        You need an address to send from.{" "}
                        {isFullAdmin ? <button className="text-primary font-medium" onClick={() => { setSettingsOpen(true); setNavOpen(false); }}>Add one in Addresses</button> : "Ask an administrator for one."}
                    </p>
                )}
            </div>
            <nav className="flex-1 overflow-y-auto px-3 pb-3 space-y-4">
                <div className="space-y-0.5">
                    {mailboxes.length > 1 && navButton(box === "all", () => update({ box: null, m: null }), <Mail className="w-4 h-4" />, "All addresses", totalUnread)}
                    {mailboxes.map((m) => navButton(
                        box === m.id,
                        () => update({ box: m.id, m: null }),
                        m.kind === "personal" ? <User className="w-4 h-4" /> : <Users className="w-4 h-4" />,
                        m.address.replace(`@${domain}`, "@"),
                        m.unread,
                        m.address,
                    ))}
                    {unassigned !== null && navButton(box === "unassigned", () => update({ box: "unassigned", m: null }), <HelpCircle className="w-4 h-4" />, "Unassigned", unassigned, "Mail to addresses nobody has")}
                </div>
                <div className="space-y-0.5 border-t pt-3">
                    {FOLDERS.map((f) => navButton(folder === f.id, () => update({ f: f.id === "inbox" ? null : f.id, m: null }), <f.icon className="w-4 h-4" />, f.label))}
                </div>
            </nav>
            <div className="border-t p-3 space-y-0.5 shrink-0">
                {isFullAdmin && navButton(false, () => setSettingsOpen(true), <Settings className="w-4 h-4" />, "Addresses", requests, requests ? `${requests} waiting for approval` : undefined)}
                {user?.role !== "mail" && <a
                    href={isMailHost ? `${window.location.protocol}//${window.location.host.replace(/^mail\./, "")}/admin` : "/admin"}
                    className="w-full flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100"
                >
                    <LayoutDashboard className="w-4 h-4" /> Admin dashboard
                </a>}
                {navButton(false, leave, <LogOut className="w-4 h-4" />, "Sign out", null, user?.email)}
            </div>
        </div>
    );

    const listTitle = `${box === "all" ? "All addresses" : box === "unassigned" ? "Unassigned" : mailboxLabel(box)} · ${FOLDERS.find((f) => f.id === folder)?.label}`;

    const list = (
        <div className="flex flex-col h-full min-w-0">
            <div className="flex items-center gap-2 px-3 h-14 border-b shrink-0">
                <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Menu" onClick={() => setNavOpen(true)}><Menu className="w-5 h-5" /></Button>
                <form className="relative flex-1" onSubmit={(e) => { e.preventDefault(); update({ q: search.trim() || null, m: null }); }}>
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search mail" className="pl-9" />
                </form>
                <Button variant="ghost" size="icon" aria-label="Refresh" onClick={refreshNow} disabled={refreshing}><RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} /></Button>
            </div>
            <div className="flex items-center justify-between px-4 py-2 text-xs text-muted-foreground border-b shrink-0">
                <span className="truncate">{query ? `Results for “${query}”` : listTitle}</span>
                {query && <button className="text-primary" onClick={() => update({ q: null })}>Clear</button>}
                {!query && folder === "trash" && messages.length > 0 && <button className="text-destructive" onClick={emptyTrash}>Empty trash</button>}
            </div>
            <div className="flex-1 overflow-y-auto">
                {listLoading && <div className="flex justify-center py-12 animate-in fade-in fill-mode-both delay-300 duration-200"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>}
                {!listLoading && error && (
                    <div className="flex flex-col items-center gap-3 py-12 px-4 text-center">
                        <AlertCircle className="w-8 h-8 text-destructive" />
                        <p className="text-sm text-muted-foreground">{error}</p>
                        <Button variant="outline" size="sm" onClick={() => loadList()}>Try again</Button>
                    </div>
                )}
                {!listLoading && !error && messages.length === 0 && (
                    <p className="py-12 px-4 text-center text-sm text-muted-foreground">
                        {mailboxes.length === 0 && unassigned === null
                            ? "You don't have a mail address yet. Ask an administrator to set one up."
                            : query ? "Nothing matches." : "Nothing here."}
                    </p>
                )}
                {!listLoading && !error && messages.map((m) => {
                    const who = m.direction === "out" || folder === "sent" ? `To: ${m.to.map((a) => a.name || a.address).join(", ")}` : m.fromName || m.fromAddr;
                    return (
                        <div
                            key={m.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => update({ m: m.id })}
                            onKeyDown={(e) => e.key === "Enter" && update({ m: m.id })}
                            className={`group flex gap-2 px-4 py-3 border-b cursor-pointer ${selected === m.id ? "bg-primary/5" : "hover:bg-gray-50"}`}
                        >
                            <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${m.isRead ? "" : "bg-primary"}`} />
                            <div className="flex-1 min-w-0">
                                <div className="flex items-baseline gap-2">
                                    <p className={`flex-1 truncate text-sm ${m.isRead ? "text-gray-700" : "font-semibold text-gray-900"}`}>{who}{(m.count ?? 1) > 1 && <span className="ml-1 text-xs font-normal text-muted-foreground">{m.count}</span>}</p>
                                    {m.hasAttachments && <Paperclip className="w-3 h-3 text-muted-foreground shrink-0" />}
                                    <span className={`text-xs shrink-0 tabular-nums ${m.isRead ? "text-muted-foreground" : "text-gray-900 font-semibold"}`}>{listDate(m.date)}</span>
                                </div>
                                <p className={`truncate text-sm ${m.isRead ? "text-gray-600" : "font-medium text-gray-900"}`}>{m.subject || "(no subject)"}</p>
                                <div className="flex items-center gap-2">
                                    <p className="flex-1 truncate text-xs text-muted-foreground">{m.snippet}</p>
                                    <button
                                        aria-label={m.starred ? "Unstar" : "Star"}
                                        onClick={(e) => { e.stopPropagation(); toggleStar(m, true); }}
                                        className={`shrink-0 ${m.starred ? "text-amber-500" : "text-gray-300 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-visible:opacity-100"}`}
                                    >
                                        <Star className="w-4 h-4" fill={m.starred ? "currentColor" : "none"} />
                                    </button>
                                </div>
                                {(box === "all" && mailboxes.length > 1) || box === "unassigned" ? (
                                    <p className="mt-1 text-[11px] text-muted-foreground truncate">{box === "unassigned" ? m.deliveredTo : mailboxLabel(m.mailboxId)}</p>
                                ) : null}
                            </div>
                        </div>
                    );
                })}
                {more && !listLoading && (
                    <div className="p-3 text-center"><Button variant="ghost" size="sm" onClick={loadMore}>Load older</Button></div>
                )}
            </div>
        </div>
    );

    const hasRemote = thread?.some((t) => expanded.has(t.id) && REMOTE_CONTENT.test(t.html));
    const inTrash = current?.folder === "trash";
    const inArchive = current?.folder === "archive";

    const reader = (
        <div className="flex flex-col h-full min-w-0 bg-gray-50">
            <div className="flex items-center gap-1 px-2 h-14 border-b bg-white shrink-0 overflow-x-auto">
                <Button variant="ghost" size="icon" className="md:hidden" aria-label="Back" onClick={() => update({ m: null })}><ArrowLeft className="w-5 h-5" /></Button>
                {current && (
                    <>
                        {inTrash || inArchive
                            ? <Button variant="ghost" size="sm" onClick={() => moveThread("inbox")}><RotateCcw className="w-4 h-4" /> Restore</Button>
                            : <Button variant="ghost" size="sm" onClick={() => moveThread("archive")}><Archive className="w-4 h-4" /> <span className="hidden sm:inline">Archive</span></Button>}
                        {inTrash
                            ? <Button variant="ghost" size="sm" className="text-destructive" onClick={deleteForever}><Trash2 className="w-4 h-4" /> Delete forever</Button>
                            : <Button variant="ghost" size="sm" onClick={() => moveThread("trash")}><Trash2 className="w-4 h-4" /> <span className="hidden sm:inline">Trash</span></Button>}
                        <Button variant="ghost" size="sm" onClick={markUnread}><MailOpen className="w-4 h-4" /> <span className="hidden sm:inline">Unread</span></Button>
                        {current.mailboxId === null && mailboxes.length > 0 && (
                            <Select onValueChange={assignTo}>
                                <SelectTrigger className="w-auto h-9 ml-auto gap-2"><SelectValue placeholder="Move to address…" /></SelectTrigger>
                                <SelectContent>
                                    {mailboxes.map((m) => <SelectItem key={m.id} value={m.id}>{m.address}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        )}
                    </>
                )}
            </div>
            <div className="flex-1 overflow-y-auto">
                {threadLoading && <div className="flex justify-center py-16 animate-in fade-in fill-mode-both delay-300 duration-200"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>}
                {!threadLoading && !thread && (
                    <div className="hidden md:flex flex-col items-center justify-center h-full gap-2 text-muted-foreground">
                        <Mail className="w-10 h-10" />
                        <p className="text-sm">Choose a message to read it</p>
                    </div>
                )}
                {!threadLoading && thread && (
                    <div className="max-w-4xl mx-auto p-3 sm:p-6 space-y-3">
                        <h1 className="text-xl font-heading font-bold text-gray-900 break-words px-1">{thread[0]?.subject || "(no subject)"}</h1>
                        {hasRemote && !showImages && (
                            <div className="flex items-center gap-3 rounded-lg border bg-white px-3 py-2 text-sm">
                                <ImageOff className="w-4 h-4 text-muted-foreground" />
                                <span className="flex-1 text-muted-foreground">Pictures from the internet are hidden, so senders can't tell you opened this.</span>
                                <Button variant="outline" size="sm" onClick={() => setShowImages(true)}>Show pictures</Button>
                            </div>
                        )}
                        {thread.map((t) => {
                            const open = expanded.has(t.id);
                            const files = t.attachments.filter((a) => !a.inline);
                            return (
                                <article key={t.id} className="rounded-xl border bg-white overflow-hidden">
                                    <header
                                        className="flex items-start gap-3 p-4 cursor-pointer"
                                        onClick={() => setExpanded((s) => { const n = new Set(s); if (n.has(t.id)) n.delete(t.id); else n.add(t.id); return n; })}
                                    >
                                        <div className="w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center font-semibold shrink-0">
                                            {(t.fromName || t.fromAddr).charAt(0).toUpperCase()}
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-baseline gap-2">
                                                <p className="font-semibold text-sm truncate">{t.fromName || t.fromAddr}</p>
                                                {t.fromName && <p className="text-xs text-muted-foreground truncate hidden sm:block">&lt;{t.fromAddr}&gt;</p>}
                                                <span className="ml-auto text-xs text-muted-foreground shrink-0">{fullDate(t.date)}</span>
                                            </div>
                                            {open ? (
                                                <div className="text-xs text-muted-foreground space-y-0.5 mt-0.5">
                                                    <p className="break-words">To: {t.to.map(formatAddr).join(", ") || t.deliveredTo}</p>
                                                    {t.cc.length > 0 && <p className="break-words">Cc: {t.cc.map(formatAddr).join(", ")}</p>}
                                                    {t.bcc.length > 0 && <p className="break-words">Bcc: {t.bcc.map(formatAddr).join(", ")}</p>}
                                                    {t.sentBy && <p>Sent by {t.sentBy}</p>}
                                                </div>
                                            ) : (
                                                <p className="text-xs text-muted-foreground truncate">{t.snippet}</p>
                                            )}
                                        </div>
                                        <button
                                            aria-label={t.starred ? "Unstar" : "Star"}
                                            onClick={(e) => { e.stopPropagation(); toggleStar(t); }}
                                            className={t.starred ? "text-amber-500" : "text-gray-300 hover:text-gray-500"}
                                        >
                                            <Star className="w-4 h-4" fill={t.starred ? "currentColor" : "none"} />
                                        </button>
                                    </header>
                                    {open && (
                                        <>
                                            <div className="px-4 pb-2"><MessageFrame html={t.html} showImages={showImages} /></div>
                                            {files.length > 0 && (
                                                <div className="flex flex-wrap gap-2 px-4 pb-3">
                                                    {files.map((a) => {
                                                        const kind = previewKind(a);
                                                        const Icon = kind === "image" ? ImageIcon : kind === "pdf" ? FileText : Paperclip;
                                                        return (
                                                            <div key={a.id} className="inline-flex items-stretch rounded-md border text-xs overflow-hidden">
                                                                <button onClick={() => openFile(a, files)} title={kind ? "Preview" : "Download"} className="inline-flex items-center gap-2 px-3 py-2 hover:bg-gray-50">
                                                                    <Icon className={`w-3.5 h-3.5 ${kind === "pdf" ? "text-red-600" : kind === "image" ? "text-primary" : ""}`} />
                                                                    <span className="max-w-[14rem] truncate">{a.filename}</span>
                                                                    <span className="text-muted-foreground">{formatSize(a.size)}</span>
                                                                </button>
                                                                {kind && (
                                                                    <button onClick={() => download(a)} aria-label={`Download ${a.filename}`} title="Download" className="border-l px-2 hover:bg-gray-50 text-muted-foreground">
                                                                        <Download className="w-3.5 h-3.5" />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                            <div className="flex flex-wrap gap-2 border-t px-4 py-3">
                                                <Button variant="outline" size="sm" onClick={() => reply(t, false)}><Reply className="w-4 h-4" /> Reply</Button>
                                                {(t.to.length + t.cc.length > 1) && <Button variant="outline" size="sm" onClick={() => reply(t, true)}><ReplyAll className="w-4 h-4" /> Reply all</Button>}
                                                <Button variant="outline" size="sm" onClick={() => forward(t)}><Forward className="w-4 h-4" /> Forward</Button>
                                            </div>
                                        </>
                                    )}
                                </article>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );

    return (
        <div className="mail-ui h-[100dvh] flex bg-white text-gray-900">
            <aside className="hidden lg:block w-64 border-r bg-white shrink-0">{sidebar}</aside>
            <Sheet open={navOpen} onOpenChange={setNavOpen}>
                <SheetContent side="left" className="mail-ui p-0 w-72 [animation-timing-function:cubic-bezier(0.32,0.72,0,1)] data-[state=open]:duration-300 data-[state=closed]:duration-200">
                    <SheetTitle className="sr-only">Mail navigation</SheetTitle>
                    {sidebar}
                </SheetContent>
            </Sheet>
            <section className={`${selected ? "hidden md:flex" : "flex"} flex-col w-full md:w-[22rem] xl:w-[26rem] md:border-r shrink-0`}>{list}</section>
            <main className={`${selected ? "flex" : "hidden md:flex"} flex-col flex-1 min-w-0`}>{reader}</main>

            <MailPreview
                items={preview?.items ?? []}
                index={preview?.index ?? null}
                onIndex={(i) => setPreview((p) => (p && i !== null ? { ...p, index: i } : null))}
            />
            <MailCompose draft={draft} mailboxes={mailboxes} onClose={() => setDraft(null)} onSent={onSent} />
            {isFullAdmin && <MailSettings open={settingsOpen} onClose={() => { setSettingsOpen(false); update({ settings: null }); }} onChanged={() => { loadMailboxes(); loadList(true); }} />}
        </div>
    );
};

export default MailApp;
