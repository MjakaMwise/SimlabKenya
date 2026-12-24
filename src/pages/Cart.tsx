import { Link } from "react-router-dom";
import { PageHead, Go } from "@/site/ui";
import CartNotice from "@/components/shop/CartNotice";
import EmptyCart from "@/components/shop/EmptyCart";
import { useCart } from "@/hooks/useCart";
import { useCartCheck } from "@/hooks/useCartCheck";
import { countOf } from "@/lib/cart";
import { getProductImage, stockOf } from "@/lib/shop";

const Cart = () => {
  const { items, removeItem, updateQuantity, getTotal } = useCart();
  const { products, changes } = useCartCheck();
  const lines = items.map((item) => {
    const p = products?.find((x) => x.id === item.id);
    const stock = p ? stockOf(p) : Infinity; // until the shop has answered; the checkout compares again before it orders
    return { ...item, stock, full: countOf(items, item.id) >= stock, image_url: p ? getProductImage(p.name, p.image_url) : item.image_url };
  });

  return (
    <>
      <PageHead title="Shopping Cart" sub="Review your items before checking out." />
      <section className="sec">
        <div className="wrap">
          <div className="crumbs"><Link to="/">Home</Link>/<Link to="/shop">Shop</Link>/<span>Cart</span></div>
          <CartNotice changes={changes} total={getTotal()} />
          {items.length === 0 ? (
            <EmptyCart />
          ) : (
            <div className="cart-grid">
              <div>
                {lines.map((item) => (
                  <div className="citem" key={`${item.id}-${item.size || "default"}`}>
                    <img src={item.image_url} alt={item.name} />
                    <div>
                      <div className="top">
                        <div>
                          <h3>{item.name}</h3>
                          {item.size && <p className="hint">Size: {item.size}</p>}
                        </div>
                        <b style={{ fontFamily: "var(--display)" }}>KES {(item.price * item.quantity).toLocaleString()}</b>
                      </div>
                      <div className="bot">
                        <div className="qty">
                          <button type="button" aria-label="Decrease quantity" onClick={() => updateQuantity(item.id, item.quantity - 1, item.size)}>−</button>
                          <span>{item.quantity}</span>
                          <button type="button" aria-label="Increase quantity" disabled={item.full} onClick={() => updateQuantity(item.id, item.quantity + 1, item.size)}>+</button>
                        </div>
                        <button type="button" className="linkbtn" onClick={() => removeItem(item.id, item.size)}>Remove</button>
                      </div>
                      {item.full && <p className="hint" role="status">Only {item.stock} left{item.size && " in all sizes together"}.</p>}
                    </div>
                  </div>
                ))}
                <Go to="/shop" cls="out">Continue shopping</Go>
              </div>
              <aside className="sum">
                <h2>Order Summary</h2>
                <div className="ln"><span>Subtotal</span><span>KES {getTotal().toLocaleString()}</span></div>
                <div className="ln"><span>Delivery</span><span>Confirmed after contact</span></div>
                <div className="ln tot"><span>Total</span><span>KES {getTotal().toLocaleString()}</span></div>
                <Go to="/checkout" cls="go xl" arrow>Checkout</Go>
              </aside>
            </div>
          )}
        </div>
      </section>
    </>
  );
};

export default Cart;
