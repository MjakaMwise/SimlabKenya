import { useEffect, useRef, useState } from "react";
import { Loader2, Paperclip, Send, X } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Attachment, Mailbox, formatSize, splitAddresses, useMailApi } from "./mailApi";

export interface ComposeDraft {
    mailboxId?: string;
    to?: string;
    cc?: string;
    subject?: string;
    text?: string;
    /** Our id of the message being answered. */
    replyTo?: string;
    /** Our id of the message being forwarded: its attachments are sent again. */
    forwardOf?: string;
    forwardAttachments?: Attachment[];
}

const MAX_BYTES = 20 * 1024 * 1024;

interface Props {
    draft: ComposeDraft | null;
    mailboxes: Mailbox[];
    onClose: () => void;
    onSent: () => void;
}

const MailCompose = ({ draft, mailboxes, onClose, onSent }: Props) => {
    const api = useMailApi();
    const { toast } = useToast();
    const [mailboxId, setMailboxId] = useState("");
    const [to, setTo] = useState("");
    const [cc, setCc] = useState("");
    const [bcc, setBcc] = useState("");
    const [showCc, setShowCc] = useState(false);
    const [subject, setSubject] = useState("");
    const [text, setText] = useState("");
    const [files, setFiles] = useState<File[]>([]);
    const [sending, setSending] = useState(false);
    const fileInput = useRef<HTMLInputElement>(null);
    const body = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        if (!draft) return;
        const personal = mailboxes.find((m) => m.kind === "personal");
        setMailboxId(draft.mailboxId && mailboxes.some((m) => m.id === draft.mailboxId) ? draft.mailboxId : (personal ?? mailboxes[0])?.id ?? "");
        setTo(draft.to ?? "");
        setCc(draft.cc ?? "");
        setBcc("");
        setShowCc(!!draft.cc);
        setSubject(draft.subject ?? "");
        setText(draft.text ?? "");
        setFiles([]);
        // Replies start typing above the quoted text.
        if (draft.replyTo || draft.forwardOf) setTimeout(() => { body.current?.focus(); body.current?.setSelectionRange(0, 0); body.current?.scrollTo(0, 0); }, 50);
    }, [draft, mailboxes]);

    const forwarded = draft?.forwardAttachments?.filter((a) => !a.inline) ?? [];
    const total = files.reduce((n, f) => n + f.size, 0) + forwarded.reduce((n, a) => n + a.size, 0);
    const recipients = [...splitAddresses(to), ...splitAddresses(cc), ...splitAddresses(bcc)];

    const addFiles = (list: FileList | null) => {
        if (!list) return;
        setFiles((f) => [...f, ...Array.from(list)]);
        if (fileInput.current) fileInput.current.value = "";
    };

    const send = async () => {
        if (!mailboxId) return toast({ title: "Choose who it is from", variant: "destructive" });
        if (!recipients.length) return toast({ title: "Add a recipient", variant: "destructive" });
        if (total > MAX_BYTES) return toast({ title: "Attachments are over 20 MB", variant: "destructive" });
        if (!subject.trim() && !window.confirm("Send without a subject?")) return;
        setSending(true);
        try {
            const form = new FormData();
            form.append("data", JSON.stringify({
                mailboxId, to: splitAddresses(to), cc: splitAddresses(cc), bcc: splitAddresses(bcc), subject: subject.trim(), text,
                ...(draft?.replyTo && { replyTo: draft.replyTo }),
                ...(draft?.forwardOf && { forwardOf: draft.forwardOf }),
            }));
            for (const f of files) form.append("files", f, f.name);
            await api("/send", { method: "POST", body: form });
            toast({ title: "Sent" });
            onSent();
            onClose();
        } catch (e) {
            toast({ title: "Not sent", description: e instanceof Error ? e.message : "Something went wrong", variant: "destructive" });
        } finally {
            setSending(false);
        }
    };

    const dirty = () => text.trim() !== (draft?.text ?? "").trim() || files.length > 0;
    const close = () => { if (!sending && (!dirty() || window.confirm("Discard this message?"))) onClose(); };

    return (
        <Dialog open={!!draft} onOpenChange={(o) => !o && close()}>
            <DialogContent className="mail-ui max-w-3xl w-[calc(100vw-1rem)] max-h-[95vh] flex flex-col gap-3 p-4 sm:p-6" onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send(); }}>
                <DialogHeader>
                    <DialogTitle>{draft?.replyTo ? "Reply" : draft?.forwardOf ? "Forward" : "New message"}</DialogTitle>
                    <DialogDescription className="sr-only">Write an email</DialogDescription>
                </DialogHeader>

                <div className="grid grid-cols-[3.5rem_1fr] items-center gap-x-2 gap-y-2 text-sm">
                    <span className="text-muted-foreground">From</span>
                    <Select value={mailboxId} onValueChange={setMailboxId}>
                        <SelectTrigger><SelectValue placeholder="Choose an address" /></SelectTrigger>
                        <SelectContent>
                            {mailboxes.map((m) => (
                                <SelectItem key={m.id} value={m.id}>{m.displayName} &lt;{m.address}&gt;</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>

                    <span className="text-muted-foreground">To</span>
                    <div className="flex gap-2">
                        <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@example.com, …" autoFocus={!draft?.replyTo} />
                        {!showCc && <Button variant="ghost" size="sm" onClick={() => setShowCc(true)}>Cc/Bcc</Button>}
                    </div>

                    {showCc && (
                        <>
                            <span className="text-muted-foreground">Cc</span>
                            <Input value={cc} onChange={(e) => setCc(e.target.value)} />
                            <span className="text-muted-foreground">Bcc</span>
                            <Input value={bcc} onChange={(e) => setBcc(e.target.value)} />
                        </>
                    )}

                    <span className="text-muted-foreground">Subject</span>
                    <Input value={subject} maxLength={500} onChange={(e) => setSubject(e.target.value)} />
                </div>

                <Textarea ref={body} value={text} onChange={(e) => setText(e.target.value)} className="flex-1 min-h-[40vh] font-sans text-sm" placeholder="Write your message" />

                {(files.length > 0 || forwarded.length > 0) && (
                    <div className="flex flex-wrap gap-2">
                        {forwarded.map((a) => (
                            <span key={a.id} className="inline-flex items-center gap-1 rounded-md border bg-muted/50 px-2 py-1 text-xs">
                                <Paperclip className="w-3 h-3" /> {a.filename} · {formatSize(a.size)}
                            </span>
                        ))}
                        {files.map((f, i) => (
                            <span key={i} className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs">
                                <Paperclip className="w-3 h-3" /> {f.name} · {formatSize(f.size)}
                                <button aria-label={`Remove ${f.name}`} onClick={() => setFiles((l) => l.filter((_, j) => j !== i))} className="ml-1 text-muted-foreground hover:text-foreground"><X className="w-3 h-3" /></button>
                            </span>
                        ))}
                    </div>
                )}

                <div className="flex items-center gap-2">
                    <input ref={fileInput} type="file" multiple hidden onChange={(e) => addFiles(e.target.files)} />
                    <Button variant="outline" onClick={() => fileInput.current?.click()}><Paperclip className="w-4 h-4" /> Attach</Button>
                    <span className={`text-xs ${total > MAX_BYTES ? "text-destructive" : "text-muted-foreground"}`}>{total > 0 && `${formatSize(total)} of 20 MB`}</span>
                    <div className="ml-auto flex gap-2">
                        <Button variant="ghost" onClick={close} disabled={sending}>Discard</Button>
                        <Button onClick={send} disabled={sending}>{sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send</Button>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
};

export default MailCompose;
