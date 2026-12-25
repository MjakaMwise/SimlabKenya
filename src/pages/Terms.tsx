import { Link } from "react-router-dom";
import { PageHead } from "@/site/ui";
import { EMAIL, LEGAL, PHONE, TEL } from "@/site/data";

const Terms = () => (
  <>
    <PageHead title="Terms and Conditions" sub="How ordering from the SIM-Lab shop works." />
    <section className="sec">
      <div className="wrap doc">
        <p>These terms are for orders in the shop on this website. The shop is run by SIM-Lab Kenya (Science in Motion (K) Ltd), IOME001 Innovation Hub, Mombasa, Kenya.</p>

        <h2>Your order</h2>
        <ul>
          <li>By placing an order you ask us for the products in your cart. You do not pay on this website.</li>
          <li>You get an order number, and a confirmation by email.</li>
          <li>We contact you within 24 hours to confirm that the products are available, the final price, and how you pay and receive them.</li>
        </ul>

        <h2>Prices and stock</h2>
        <ul>
          <li>Prices are in Kenya shillings (KES). The total at the checkout does not include delivery.</li>
          <li>If a price or the stock changes while a product is in your cart, the checkout shows you the change before you order.</li>
        </ul>

        <h2>Delivery and payment</h2>
        <ul>
          <li>Pickup at IOME001 Innovation Hub is free. You pay when you collect your order, with cash or M-Pesa.</li>
          <li>For delivery within Mombasa you pay on delivery, with cash or M-Pesa.</li>
          <li>For delivery outside Mombasa you pay before we ship. We give you the M-Pesa or bank details when we contact you.</li>
          <li>We also tell you the delivery fee when we contact you.</li>
        </ul>

        <h2>Changes and problems</h2>
        <p>Do you want to change or cancel your order, or is something wrong with it? Tell us your order number and we will look at it with you. {LEGAL.returns}</p>

        <h2>Programs</h2>
        <p>These terms are only about the shop. Fees and refunds for programs such as Ocean Shujaa are explained in our <Link to="/faq">FAQ</Link>.</p>

        <h2>Contact</h2>
        <p>Write to <a href={`mailto:${EMAIL}`}>{EMAIL}</a> or call <a href={TEL}>{PHONE}</a>. What we do with your details is in our <Link to="/privacy">privacy policy</Link>.</p>
        {LEGAL.approved && <p>Last changed on {LEGAL.approved}.</p>}
      </div>
    </section>
  </>
);

export default Terms;
