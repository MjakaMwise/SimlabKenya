import { useCallback, useEffect, useState } from "react";

/** Whether the shop is switched on (set by an admin). `enabled` is null while loading and when there is no answer. */
export const useShopEnabled = () => {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`/api/settings answered ${r.status}`))))
      .then((d) => setEnabled(!!d.shop_enabled))
      .catch(() => setFailed(true));
  }, []);

  useEffect(load, [load]);

  return { enabled, failed, retry: load };
};
