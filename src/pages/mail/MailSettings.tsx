import { useCallback, useEffect, useState } from "react";
import { Loader2, Pencil, Plus, Trash2, Users, User } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { splitAddresses, useMailApi } from "./mailApi";

interface AdminMailbox { id: string; localPart: string; displayName: string; kind: "personal" | "shared"; ownerId: string | null; forwardTo: string[]; memberIds: string[] }
interface StaffUser { id: string; name: string; email: string; role: string }
type Form = { id?: string; localPart: string; displayName: string; kind: "personal" | "shared"; ownerId: string; memberIds: string[]; forwardTo: string };

const empty: Form = { localPart: "", displayName: "", kind: "personal", ownerId: "", memberIds: [], forwardTo: "" };

/** Administrators: create addresses, give each person their own, and delegate shared ones (info@, marketing@). */
const MailSettings = ({ open, onClose, onChanged }: { open: boolean; onClose: () => void; onChanged: () => void }) => {
    const api = useMailApi();
    const { toast } = useToast();
    const [domain, setDomain] = useState("");
    const [mailboxes, setMailboxes] = useState<AdminMailbox[]>([]);
    const [users, setUsers] = useState<StaffUser[]>([]);
    const [loading, setLoading] = useState(true);
    const [form, setForm] = useState<Form | null>(null);
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        try {
            const d = await api<{ domain: string; mailboxes: AdminMailbox[]; users: StaffUser[] }>("/admin/mailboxes");
            setDomain(d.domain);
            setMailboxes(d.mailboxes);
            setUsers(d.users);
        } catch (e) {
            toast({ title: "Could not load mailboxes", description: (e as Error).message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    }, [api, toast]);

    useEffect(() => { if (open) load(); }, [open, load]);

    const userName = (id: string | null) => users.find((u) => u.id === id)?.name ?? "Nobody";

    const save = async () => {
        if (!form) return;
        setSaving(true);
        try {
            const body = JSON.stringify({
                localPart: form.localPart, displayName: form.displayName, kind: form.kind,
                ownerId: form.kind === "personal" ? form.ownerId || null : null,
                memberIds: form.kind === "shared" ? form.memberIds : [],
                forwardTo: splitAddresses(form.forwardTo),
            });
            await api(form.id ? `/admin/mailboxes/${form.id}` : "/admin/mailboxes", { method: form.id ? "PUT" : "POST", body });
            toast({ title: "Saved" });
            setForm(null);
            await load();
            onChanged();
        } catch (e) {
            toast({ title: "Not saved", description: (e as Error).message, variant: "destructive" });
        } finally {
            setSaving(false);
        }
    };

    const remove = async (m: AdminMailbox) => {
        if (!window.confirm(`Delete ${m.localPart}@${domain}? Its mail moves to Unassigned, and new mail to this address lands there too.`)) return;
        try {
            await api(`/admin/mailboxes/${m.id}`, { method: "DELETE" });
            await load();
            onChanged();
        } catch (e) {
            toast({ title: "Not deleted", description: (e as Error).message, variant: "destructive" });
        }
    };

    // Picking an owner suggests the address and name from their account.
    const pickOwner = (id: string) => {
        const u = users.find((x) => x.id === id);
        setForm((f) => f && ({
            ...f,
            ownerId: id,
            localPart: f.localPart || (u ? u.name.split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9._-]/g, "") : ""),
            displayName: f.displayName || (u?.name ?? ""),
        }));
    };

    return (
        <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
            <DialogContent className="max-w-2xl w-[calc(100vw-1rem)] max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{form ? (form.id ? "Edit address" : "New address") : "Mail addresses"}</DialogTitle>
                    <DialogDescription>
                        {form ? `An address on @${domain}.` : "Personal addresses belong to one person. Shared addresses (like info@) can be read and sent from by the people you choose, and by all administrators."}
                    </DialogDescription>
                </DialogHeader>

                {!form && (
                    <>
                        {loading ? (
                            <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
                        ) : (
                            <div className="divide-y border rounded-md">
                                {mailboxes.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No addresses yet. Add one for each person, then shared ones like info@.</p>}
                                {mailboxes.map((m) => (
                                    <div key={m.id} className="flex items-center gap-3 p-3">
                                        {m.kind === "personal" ? <User className="w-4 h-4 text-muted-foreground shrink-0" /> : <Users className="w-4 h-4 text-muted-foreground shrink-0" />}
                                        <div className="flex-1 min-w-0">
                                            <p className="font-medium truncate">{m.localPart}@{domain}</p>
                                            <p className="text-xs text-muted-foreground truncate">
                                                {m.kind === "personal" ? userName(m.ownerId) : m.memberIds.length ? m.memberIds.map(userName).join(", ") : "Administrators only"}
                                                {m.forwardTo.length > 0 && ` · copies to ${m.forwardTo.join(", ")}`}
                                            </p>
                                        </div>
                                        <Button variant="ghost" size="icon" aria-label="Edit" onClick={() => setForm({ ...m, ownerId: m.ownerId ?? "", forwardTo: m.forwardTo.join(", ") })}><Pencil className="w-4 h-4" /></Button>
                                        <Button variant="ghost" size="icon" aria-label="Delete" onClick={() => remove(m)}><Trash2 className="w-4 h-4" /></Button>
                                    </div>
                                ))}
                            </div>
                        )}
                        <DialogFooter>
                            <Button onClick={() => setForm({ ...empty })}><Plus className="w-4 h-4" /> Add address</Button>
                        </DialogFooter>
                    </>
                )}

                {form && (
                    <div className="space-y-4">
                        <div className="flex gap-2">
                            {(["personal", "shared"] as const).map((k) => (
                                <Button key={k} type="button" variant={form.kind === k ? "default" : "outline"} size="sm" onClick={() => setForm({ ...form, kind: k })}>
                                    {k === "personal" ? <User className="w-4 h-4" /> : <Users className="w-4 h-4" />} {k === "personal" ? "Personal" : "Shared"}
                                </Button>
                            ))}
                        </div>

                        {form.kind === "personal" && (
                            <div className="space-y-2">
                                <Label>Belongs to</Label>
                                <Select value={form.ownerId} onValueChange={pickOwner}>
                                    <SelectTrigger><SelectValue placeholder="Choose a person" /></SelectTrigger>
                                    <SelectContent>
                                        {users.map((u) => <SelectItem key={u.id} value={u.id}>{u.name} ({u.email})</SelectItem>)}
                                    </SelectContent>
                                </Select>
                            </div>
                        )}

                        <div className="space-y-2">
                            <Label htmlFor="local">Address</Label>
                            <div className="flex items-center gap-2">
                                <Input id="local" value={form.localPart} onChange={(e) => setForm({ ...form, localPart: e.target.value.toLowerCase().trim() })} placeholder={form.kind === "personal" ? "amina" : "info"} />
                                <span className="text-sm text-muted-foreground whitespace-nowrap">@{domain}</span>
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="display">Name shown to recipients</Label>
                            <Input id="display" value={form.displayName} maxLength={100} onChange={(e) => setForm({ ...form, displayName: e.target.value })} placeholder={form.kind === "personal" ? "Amina Wanjiru" : "SIM-Lab Kenya"} />
                        </div>

                        {form.kind === "shared" && (
                            <div className="space-y-2">
                                <Label>Who can read and send as this address</Label>
                                <p className="text-xs text-muted-foreground">Administrators always can.</p>
                                <div className="grid sm:grid-cols-2 gap-2">
                                    {users.filter((u) => u.role !== "admin").map((u) => (
                                        <label key={u.id} className="flex items-center gap-2 text-sm cursor-pointer">
                                            <Checkbox
                                                checked={form.memberIds.includes(u.id)}
                                                onCheckedChange={(c) => setForm({ ...form, memberIds: c ? [...form.memberIds, u.id] : form.memberIds.filter((x) => x !== u.id) })}
                                            />
                                            {u.name}
                                        </label>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div className="space-y-2">
                            <Label htmlFor="fwd">Also forward a copy to (optional)</Label>
                            <Input id="fwd" value={form.forwardTo} onChange={(e) => setForm({ ...form, forwardTo: e.target.value })} placeholder="someone@gmail.com" />
                            <p className="text-xs text-muted-foreground">Each address must be verified under Email Routing → Destination addresses in Cloudflare, or the copy is not delivered.</p>
                        </div>

                        <DialogFooter className="gap-2">
                            <Button variant="outline" onClick={() => setForm(null)}>Back</Button>
                            <Button onClick={save} disabled={saving || !form.localPart || !form.displayName || (form.kind === "personal" && !form.ownerId)}>
                                {saving && <Loader2 className="w-4 h-4 animate-spin" />} Save
                            </Button>
                        </DialogFooter>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
};

export default MailSettings;
