import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAdminAuth } from "@/hooks/useAdminAuth";
import { MAIL_BASE } from "@/lib/host";
import MailApp from "./MailApp";

/** Same staff sign-in as the admin (password + emailed code); comes back to Mail afterwards. */
const MailGate = () => {
    const { user, isMfaVerified } = useAdminAuth();
    const navigate = useNavigate();
    const signedIn = !!user && isMfaVerified;

    useEffect(() => {
        document.title = "SIM-Lab Mail";
        if (!signedIn) navigate(`/admin/login?next=${encodeURIComponent(MAIL_BASE)}`, { replace: true });
    }, [signedIn, navigate]);

    return signedIn ? <MailApp /> : null;
};

export default MailGate;
