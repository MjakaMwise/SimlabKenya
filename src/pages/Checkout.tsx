import { useRef, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { z } from "zod";
import CartNotice from "@/components/shop/CartNotice";
import EmptyCart from "@/components/shop/EmptyCart";
import { PageHead } from "@/site/ui";
import { useSite } from "@/site/SiteContext";
import { useCart } from "@/hooks/useCart";
import { useCartCheck } from "@/hooks/useCartCheck";
import { holds, noteOrderSent, unansweredOrder, type ProductState } from "@/lib/cart";
import { loadProducts } from "@/lib/shop";

const checkoutSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  email: z.string().trim().email("Invalid email address").max(255),
  phone: z.string().trim().min(10, "Phone number must be at least 10 digits").max(20),
  deliveryMethod: z.enum(["pickup", "delivery"]),
  deliveryLocation: z.string().optional(),
  deliveryAddress: z.string().max(500).optional(),
  additionalNotes: z.string().max(300).optional(),
  termsAccepted: z.literal(true, { errorMap: () => ({ message: "You must accept the terms" }) }),
});

type CheckoutFormData = z.infer<typeof checkoutSchema>;

const NOT_REACHED = "We could not reach the shop, so nothing was ordered. Please check your connection and try again.";
const CLOSED = "The shop has just closed, so nothing was ordered. Your cart stays here for when it opens again.";
const WRONG_DETAILS = "The shop did not accept these details. Please check your name, email address and phone number, then try again.";
const REFUSED = "The shop did not accept your order. Please wait a few minutes and try again.";
const UNANSWERED =
  "We sent your order but got no answer, so we cannot tell whether it arrived. Please look for our confirmation in your email before you order again, or contact us.";
const SENT_ELSEWHERE =
  "An order from this browser has no answer yet. If you sent it in another tab, please look there. Otherwise look for our confirmation in your email before you order again, or contact us.";
const CART_CHANGED = "Your cart was changed meanwhile, so nothing was ordered. Please look at it again.";

const Checkout = () => {
  const navigate = useNavigate();
  const { items, getTotal, removeOrdered, currentItems, placing, setPlacing } = useCart();
  const { changes, check } = useCartCheck();
  const { toast } = useSite();
  const [placed, setPlaced] = useState(false);
  /** The unanswered order that the buyer knows about. */
  const known = useRef(unansweredOrder());
  const [problem, setProblem] = useState(() => (!placing && known.current ? UNANSWERED : ""));
  const [errors, setErrors] = useState<Partial<Record<keyof CheckoutFormData, string>>>({});

  const [formData, setFormData] = useState<CheckoutFormData>({
    name: "",
    email: "",
    phone: "",
    deliveryMethod: "pickup",
    deliveryLocation: "",
    deliveryAddress: "",
    additionalNotes: "",
    termsAccepted: false as unknown as true,
  });

  const handleInputChange = (field: keyof CheckoutFormData, value: string | boolean) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  /** Sends the order and returns its number, or shows the buyer what has to be looked at first and returns nothing. */
  const placeOrder = async (): Promise<string | undefined> => {
    // The buyer agreed to what is on the screen. If the shop has changed since, they have to see that first.
    const products = await loadProducts().catch(() => undefined);
    if (!products) {
      setProblem(products === null ? CLOSED : NOT_REACHED);
      return;
    }
    if (check(products)) return;
    // The same cart can be open in another tab, and the order can be on its way there or have just arrived.
    const other = unansweredOrder();
    if (other && other !== known.current) {
      known.current = other;
      setProblem(SENT_ELSEWHERE);
      return;
    }
    if (!holds(currentItems(), items)) {
      setProblem(CART_CHANGED);
      return;
    }

    const orderItems = items.map((item) => ({
      id: item.id,
      name: item.name,
      price: item.price,
      quantity: item.quantity,
      size: item.size,
    }));
    const deliver = formData.deliveryMethod === "delivery";

    noteOrderSent(true);
    known.current = unansweredOrder();
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_name: formData.name.trim(),
        customer_email: formData.email.trim(),
        customer_phone: formData.phone.trim(),
        delivery_method: formData.deliveryMethod,
        delivery_location: deliver ? formData.deliveryLocation : undefined,
        delivery_address: deliver ? formData.deliveryAddress?.trim() : undefined,
        items: orderItems,
        total_amount: getTotal(),
        additional_notes: formData.additionalNotes?.trim() || undefined,
      }),
    }).catch(() => undefined);
    const answer = await res?.json().catch(() => undefined);

    if (res?.ok && answer?.order_number) {
      noteOrderSent(false);
      return answer.order_number;
    }
    if (!res || res.ok || res.status >= 500) {
      setProblem(UNANSWERED);
      return;
    }

    // Refused, so nothing was ordered. 409 means that the cart no longer fits: `items` says how those products are now.
    noteOrderSent(false);
    if (res.status === 409) {
      const told: ProductState[] = Array.isArray(answer?.items) ? answer.items.filter((t: ProductState | null) => t?.id) : [];
      const list = await loadProducts().catch(() => null);
      const shop = list ? list.map((p) => ({ ...p, ...told.find((t) => t.id === p.id) })) : told;
      if (check(shop, !!list)) return;
    }
    setProblem(res.status === 400 ? WRONG_DETAILS : typeof answer?.error === "string" ? answer.error : REFUSED);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (placing) return;

    // Validate
    const fieldErrors: Partial<Record<keyof CheckoutFormData, string>> = {};
    const result = checkoutSchema.safeParse(formData);
    if (!result.success) {
      result.error.errors.forEach((err) => {
        const path = err.path[0] as keyof CheckoutFormData;
        fieldErrors[path] = err.message;
      });
    }
    // Additional validation for delivery
    if (formData.deliveryMethod === "delivery") {
      if (!formData.deliveryLocation) fieldErrors.deliveryLocation = "Please select a location";
      if (!formData.deliveryAddress?.trim()) fieldErrors.deliveryAddress = "Please enter your delivery address";
    }
    if (Object.keys(fieldErrors).length) {
      setErrors(fieldErrors);
      toast("Some fields need your attention.");
      return;
    }

    setPlacing(true);
    setProblem("");
    try {
      const orderNumber = await placeOrder();
      if (orderNumber) {
        setPlaced(true);
        removeOrdered(items);
        // Takes the place of the checkout in the history, so the back button does not lead there again.
        navigate(`/order-confirmation?order=${encodeURIComponent(orderNumber)}`, { replace: true });
      } else if (window.location.pathname !== "/checkout") {
        // the buyer has looked at another page meanwhile and does not see the message
        toast("Your order is not confirmed. Please read the message at the checkout.");
      }
    } finally {
      setPlacing(false);
    }
  };

  if (placed) return null; // on the way to the confirmation
  if (items.length === 0) {
    return (
      <>
        <PageHead title="Checkout" sub="Tell us where to reach you and how you'd like to receive your order." />
        <section className="sec">
          <div className="wrap" style={{ maxWidth: 860 }}>
            <CartNotice changes={changes} total={0} />
            <EmptyCart />
          </div>
        </section>
      </>
    );
  }

  const err = (k: keyof CheckoutFormData) => errors[k] && <span className="err">{errors[k]}</span>;
  const pay =
    formData.deliveryMethod === "pickup"
      ? "Pay when you collect your order at IOME001 Innovation Hub (cash or M-Pesa)."
      : formData.deliveryLocation === "mombasa"
      ? "Pay on delivery. Cash or M-Pesa accepted."
      : formData.deliveryLocation === "outside"
      ? "Payment is required before shipping. We'll contact you with M-Pesa or bank details."
      : "Select a delivery option to see payment details.";

  return (
    <>
      <PageHead title="Checkout" sub="Tell us where to reach you and how you'd like to receive your order." />
      <section className="sec">
        <div className="wrap" style={{ maxWidth: 860 }}>
          <div className="crumbs"><Link to="/">Home</Link>/<Link to="/shop">Shop</Link>/<Link to="/cart">Cart</Link>/<span>Checkout</span></div>
          <form onSubmit={handleSubmit} noValidate style={{ gap: 24 }}>
            <div className="sec-card">
              <h2>Contact Information</h2>
              <div className="two">
                <label htmlFor="name">Full Name *
                  <input type="text" id="name" autoComplete="name" value={formData.name} onChange={(e) => handleInputChange("name", e.target.value)} placeholder="John Doe" />
                  {err("name")}
                </label>
                <label htmlFor="email">Email Address *
                  <input type="email" id="email" autoComplete="email" value={formData.email} onChange={(e) => handleInputChange("email", e.target.value)} placeholder="john@example.com" />
                  {err("email")}
                </label>
              </div>
              <label htmlFor="phone">Phone Number *
                <input type="tel" id="phone" autoComplete="tel" value={formData.phone} onChange={(e) => handleInputChange("phone", e.target.value)} placeholder="+254 712 345 678" />
                {err("phone")}
              </label>
            </div>

            <div className="sec-card">
              <h2>Delivery Details</h2>
              <div className="opts">
                <button type="button" className="opt" aria-pressed={formData.deliveryMethod === "pickup"} onClick={() => handleInputChange("deliveryMethod", "pickup")}>
                  <b>Pickup at IOME001 Hub</b><small>Free. Pay on collection.</small>
                </button>
                <button type="button" className="opt" aria-pressed={formData.deliveryMethod === "delivery"} onClick={() => handleInputChange("deliveryMethod", "delivery")}>
                  <b>Delivery to my address</b><small>Fee confirmed after contact.</small>
                </button>
              </div>
              {formData.deliveryMethod === "delivery" && (
                <>
                  <div className="opts">
                    <button type="button" className="opt" aria-pressed={formData.deliveryLocation === "mombasa"} onClick={() => handleInputChange("deliveryLocation", "mombasa")}>
                      <b>Within Mombasa</b><small>Pay on delivery</small>
                    </button>
                    <button type="button" className="opt" aria-pressed={formData.deliveryLocation === "outside"} onClick={() => handleInputChange("deliveryLocation", "outside")}>
                      <b>Outside Mombasa</b><small>Payment before shipping</small>
                    </button>
                  </div>
                  {err("deliveryLocation")}
                  <label htmlFor="address">Delivery Address *
                    <textarea id="address" rows={3} maxLength={500} value={formData.deliveryAddress} onChange={(e) => handleInputChange("deliveryAddress", e.target.value)} placeholder="Full address including landmarks" style={{ minHeight: 90 }} />
                    <span className="hint">{formData.deliveryAddress?.length || 0}/500</span>
                    {err("deliveryAddress")}
                  </label>
                </>
              )}
            </div>

            <div className="sec-card">
              <h2>Additional Information</h2>
              <label htmlFor="notes">Special instructions (optional)
                <textarea id="notes" maxLength={300} value={formData.additionalNotes} onChange={(e) => handleInputChange("additionalNotes", e.target.value)} placeholder="Any special requests for your order" style={{ minHeight: 80 }} />
                <span className="hint">{formData.additionalNotes?.length || 0}/300</span>
              </label>
            </div>

            <div className="sec-card">
              <h2>Order Summary</h2>
              <div>
                {items.map((item) => (
                  <div key={`${item.id}-${item.size}`} className="crow" style={{ justifyContent: "space-between" }}>
                    <div>
                      <b>{item.name}</b>
                      <p className="hint">{item.size && `Size: ${item.size} · `}Qty: {item.quantity}</p>
                    </div>
                    <b>KES {(item.price * item.quantity).toLocaleString()}</b>
                  </div>
                ))}
              </div>
              <div className="sum" style={{ position: "static", border: 0, padding: 0 }}>
                <div className="ln"><span>Subtotal</span><span>KES {getTotal().toLocaleString()}</span></div>
                <div className="ln"><span>Delivery</span><span>Confirmed after contact</span></div>
                <div className="ln tot"><span>Total</span><span>KES {getTotal().toLocaleString()}</span></div>
              </div>
              <p className="note"><b>Payment:</b> {pay}</p>
            </div>

            <label className="chkrow" htmlFor="terms" style={{ display: "flex" }}>
              <input type="checkbox" id="terms" checked={!!formData.termsAccepted} onChange={(e) => handleInputChange("termsAccepted", e.target.checked)} />
              {/* in a new tab, so that the filled-in form stays */}
              <span>I agree to the <Link to="/terms" target="_blank">terms and conditions</Link> and <Link to="/privacy" target="_blank">privacy policy</Link>.</span>
            </label>
            {err("termsAccepted")}

            <CartNotice changes={changes} total={getTotal()}>Nothing was ordered yet. If this is fine for you, press Place order.</CartNotice>
            {problem && <div className="alert bad" role="alert">{problem}</div>}

            <div className="row">
              <Link className="btn out" to="/cart">Back to cart</Link>
              <button className="btn go xl" type="submit" disabled={placing}>{placing ? "Placing order..." : "Place order"}</button>
            </div>
          </form>
        </div>
      </section>
    </>
  );
};

export default Checkout;
