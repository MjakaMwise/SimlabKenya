import { PageHead, Go } from "@/site/ui";
import { useShopEnabled } from "@/hooks/useShopEnabled";
import ShopUnreachable from "./ShopUnreachable";

/** Renders its children only while the shop is switched on in the admin area. */
const ShopGate = ({ children }: { children: React.ReactNode }) => {
  const { enabled, failed, retry } = useShopEnabled();
  if (enabled) return <>{children}</>;
  return (
    <>
      <PageHead title="SIM-Lab Shop" sub="Educational games, merchandise and science resources." />
      <section className="sec">
        <div className="wrap">
          {failed ? (
            <ShopUnreachable retry={retry} />
          ) : (
            <div className="shop-state">
              {enabled === null ? (
                <p>Loading...</p>
              ) : (
                <>
                  <h2 className="h2" style={{ margin: 0 }}>The shop is closed</h2>
                  <p>We are not taking orders right now. Please check back soon.</p>
                  <Go to="/" cls="go">Back to home</Go>
                </>
              )}
            </div>
          )}
        </div>
      </section>
    </>
  );
};

export default ShopGate;
