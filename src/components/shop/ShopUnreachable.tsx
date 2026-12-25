/** Shown when the shop gives no answer, which is not the same as a closed or an empty shop. */
const ShopUnreachable = ({ retry }: { retry: () => void }) => (
  <div className="shop-state" role="alert">
    <h2 className="h2" style={{ margin: 0 }}>We could not reach the shop</h2>
    <p>Please check your connection and try again.</p>
    <button type="button" className="btn go" onClick={retry}>Try again</button>
  </div>
);

export default ShopUnreachable;
