import { useEffect } from "react";
import { Go } from "@/site/ui";

const EmptyCart = () => {
  // a long page has just become a short one: do not leave the buyer looking at the footer
  useEffect(() => { window.scrollTo(0, 0); }, []);
  return (
    <div className="shop-state">
      <h2 className="h2" style={{ margin: 0 }}>Your cart is empty</h2>
      <p>Have a look at our products and add what you like.</p>
      <Go to="/shop" cls="go">Browse products</Go>
    </div>
  );
};

export default EmptyCart;
