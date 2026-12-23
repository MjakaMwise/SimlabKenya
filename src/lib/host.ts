// The Mail app is served by this same build on its own host (mail.simlabkenya.co.ke). There it owns "/";
// on the main site it is also reachable at /mail (handy for local development).
export const isMailHost = typeof window !== "undefined" && window.location.hostname.startsWith("mail.");
export const MAIL_BASE = isMailHost ? "/" : "/mail";
export const MAIL_APP_URL = import.meta.env.VITE_MAIL_APP_URL || "https://mail.simlabkenya.co.ke";
