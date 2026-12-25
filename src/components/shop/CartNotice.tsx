import type { ReactNode } from "react";
import { kes } from "@/lib/shop";

/** Tells the buyer what the shop changed in the cart, and what the cart costs now. */
const CartNotice = ({ changes, total, children }: { changes: string[]; total: number; children?: ReactNode }) => {
  if (!changes.length) return null;
  return (
    <div className="alert warn" role="alert">
      <div>
        <b>The shop has changed since you filled your cart</b>
        <ul>{changes.map((c) => <li key={c}>{c}</li>)}</ul>
        {total > 0 && <p>Your new total is <strong>{kes(total)}</strong>. {children}</p>}
      </div>
    </div>
  );
};

export default CartNotice;
