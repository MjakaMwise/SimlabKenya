import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isMailHost } from "@/lib/host";
import logo from "@/assets/logo.jpeg";

const LOCAL_PART_RE = /^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$/;

/** Ask for a @simlabkenya.co.ke address. The account works once an administrator approves it. */
const MailSignup = () => {
    const [domain, setDomain] = useState("simlabkenya.co.ke");
    const [name, setName] = useState("");
    const [localPart, setLocalPart] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [confirm, setConfirm] = useState("");
    const [available, setAvailable] = useState<boolean | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [done, setDone] = useState<string | null>(null);
    const loginHref = isMailHost ? "/admin/login" : "/admin/login?next=%2Fmail";

    useEffect(() => { document.title = "Ask for an address · SIM-Lab Mail"; }, []);

    // Check the address while typing (debounced).
    useEffect(() => {
        setAvailable(null);
        if (localPart.length < 3 || !LOCAL_PART_RE.test(localPart)) return;
        const t = setTimeout(async () => {
            try {
                const r = await fetch(`/api/mail/signup/check?localPart=${encodeURIComponent(localPart)}`);
                if (!r.ok) return;
                const d = await r.json();
                setDomain(d.domain);
                setAvailable(d.available);
            } catch { /* offline: checked again on submit */ }
        }, 350);
        return () => clearTimeout(t);
    }, [localPart]);

    const localError = localPart && !LOCAL_PART_RE.test(localPart) ? "Use letters, numbers, dots, dashes or underscores" : localPart && localPart.length < 3 ? "At least 3 characters" : "";
    const mismatch = confirm.length > 0 && password !== confirm;

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError("");
        if (password !== confirm) return setError("The passwords don't match");
        setBusy(true);
        try {
            const r = await fetch("/api/mail/signup", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name, localPart, email, password }),
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
            setDone(d.address);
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
                    <h1 className="text-2xl font-heading font-bold text-white">SIM-Lab Mail</h1>
                    <p className="text-primary-foreground/80 text-sm mt-1">Ask for a SIM-Lab email address</p>
                </div>

                {done ? (
                    <div className="p-6 space-y-4 text-center">
                        <CheckCircle2 className="w-12 h-12 text-green-600 mx-auto" />
                        <h2 className="text-lg font-semibold">Request sent</h2>
                        <p className="text-sm text-muted-foreground">
                            An administrator will review your request for <strong className="text-foreground">{done}</strong>.
                            We'll email <strong className="text-foreground">{email}</strong> when it's approved. Then sign in with your new address or that email, and your password.
                        </p>
                        <Button asChild variant="outline" className="w-full"><Link to={loginHref}>Back to sign in</Link></Button>
                    </div>
                ) : (
                    <form onSubmit={submit} className="p-6 space-y-4">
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
                            <Label htmlFor="local">Address you want</Label>
                            <div className="flex items-center gap-2">
                                <Input id="local" value={localPart} onChange={(e) => setLocalPart(e.target.value.toLowerCase().replace(/\s/g, ""))} required placeholder="firstname" autoComplete="off" />
                                <span className="text-sm text-muted-foreground whitespace-nowrap">@{domain}</span>
                            </div>
                            {localError ? (
                                <p className="text-xs text-destructive">{localError}</p>
                            ) : available === true ? (
                                <p className="text-xs text-green-700 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Available</p>
                            ) : available === false ? (
                                <p className="text-xs text-destructive flex items-center gap-1"><XCircle className="w-3.5 h-3.5" /> Not available, try another</p>
                            ) : null}
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="email">Your personal email</Label>
                            <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="you@gmail.com" />
                            <p className="text-xs text-muted-foreground">Your sign-in codes are sent here. You can sign in with this email or your new address.</p>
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
                        <Button type="submit" variant="cta" size="lg" className="w-full" disabled={busy || !!localError || available === false || mismatch}>
                            {busy ? <><Loader2 className="w-4 h-4 animate-spin" /> Sending…</> : "Ask for this address"}
                        </Button>
                        <p className="text-center text-sm text-muted-foreground">
                            Already have an account? <Link to={loginHref} className="text-primary font-medium">Sign in</Link>
                        </p>
                    </form>
                )}
            </div>
        </div>
    );
};

export default MailSignup;
