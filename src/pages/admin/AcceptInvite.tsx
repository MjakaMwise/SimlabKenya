import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import logo from "@/assets/logo.jpeg";

interface Invite { email: string; name: string; mailAddress: string | null }

/** Staff join the admin only through an emailed invitation: here they choose their password. */
const AcceptInvite = () => {
    const [params] = useSearchParams();
    const token = params.get("token") ?? "";
    const [invite, setInvite] = useState<Invite | null>(null);
    const [loadError, setLoadError] = useState("");
    const [name, setName] = useState("");
    const [password, setPassword] = useState("");
    const [confirm, setConfirm] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [done, setDone] = useState<{ email: string; mailAddress: string | null } | null>(null);

    useEffect(() => {
        document.title = "Accept invitation · SIM-Lab Admin";
        fetch(`/api/admin/invite?token=${encodeURIComponent(token)}`)
            .then(async (r) => {
                const d = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(d.error || "This invitation link is not valid.");
                setInvite(d);
                setName(d.name);
            })
            .catch((e) => setLoadError(e.message));
    }, [token]);

    const mismatch = confirm.length > 0 && password !== confirm;

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError("");
        if (password !== confirm) return setError("The passwords don't match");
        setBusy(true);
        try {
            const r = await fetch("/api/admin/invite/accept", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token, name, password }),
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
            setDone(d);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Something went wrong");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary/10 via-background to-accent/10 p-4">
            <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
                <div className="bg-primary p-6 text-center">
                    <img src={logo} alt="SIM-Lab Kenya" className="w-16 h-16 rounded-full mx-auto mb-4 border-4 border-white/20" />
                    <h1 className="text-2xl font-heading font-bold text-white">Join the SIM-Lab admin</h1>
                    <p className="text-primary-foreground/80 text-sm mt-1">Accept your invitation</p>
                </div>

                <div className="p-6">
                    {!invite && !loadError && <div className="flex justify-center py-8"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>}

                    {loadError && (
                        <div className="space-y-4 text-center">
                            <AlertCircle className="w-10 h-10 text-destructive mx-auto" />
                            <p className="text-sm text-muted-foreground">{loadError}</p>
                            <Button asChild variant="outline" className="w-full"><Link to="/admin/login">Go to sign in</Link></Button>
                        </div>
                    )}

                    {done && (
                        <div className="space-y-4 text-center">
                            <CheckCircle2 className="w-12 h-12 text-green-600 mx-auto" />
                            <h2 className="text-lg font-semibold">You're in</h2>
                            <p className="text-sm text-muted-foreground">
                                Sign in with <strong className="text-foreground">{done.email}</strong> and your new password. A code will be emailed to you to finish signing in.
                                {done.mailAddress && <> Your email address <strong className="text-foreground">{done.mailAddress}</strong> is ready in SIM-Lab Mail.</>}
                            </p>
                            <Button asChild variant="cta" className="w-full"><Link to="/admin/login">Sign in</Link></Button>
                        </div>
                    )}

                    {invite && !done && (
                        <form onSubmit={submit} className="space-y-4">
                            <p className="text-sm text-muted-foreground">
                                You were invited as <strong className="text-foreground">{invite.email}</strong>
                                {invite.mailAddress && <>, with the email address <strong className="text-foreground">{invite.mailAddress}</strong></>}. Choose a password to finish.
                            </p>
                            {error && (
                                <div className="flex items-center gap-2 p-3 bg-destructive/10 text-destructive rounded-lg text-sm">
                                    <AlertCircle className="w-4 h-4 shrink-0" /> {error}
                                </div>
                            )}
                            <div className="space-y-2">
                                <Label htmlFor="name">Your name</Label>
                                <Input id="name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={120} autoComplete="name" />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="pw">Password</Label>
                                <Input id="pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={10} autoComplete="new-password" placeholder="At least 10 characters" />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="pw2">Repeat password</Label>
                                <Input id="pw2" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required autoComplete="new-password" />
                                {mismatch && <p className="text-xs text-destructive">The passwords don't match</p>}
                            </div>
                            <Button type="submit" variant="cta" size="lg" className="w-full" disabled={busy || mismatch}>
                                {busy ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving…</> : "Create my account"}
                            </Button>
                        </form>
                    )}
                </div>
            </div>
        </div>
    );
};

export default AcceptInvite;
