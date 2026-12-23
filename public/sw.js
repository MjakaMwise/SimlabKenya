/* Retired. Team Desk notifications used to be registered on simlabkenya.co.ke/admin; the admin now lives on
   admin.simlabkenya.co.ke and registers its own. This version removes the old registration from browsers that
   still have it, so nobody gets each notification twice. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const sub = await self.registration.pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
    } catch { /* nothing to remove */ }
    await self.registration.unregister();
  })());
});
