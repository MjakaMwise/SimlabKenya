import { useState } from "react";
import { useCart } from "@/hooks/useCart";
import { useSite } from "@/site/SiteContext";
import { countOf } from "@/lib/cart";
import { getProductImage, sizesOf, stockOf, type Product } from "@/lib/shop";

const ProductCard = ({ product }: { product: Product }) => {
  const [size, setSize] = useState("");
  const [quantity, setQuantity] = useState(1);
  const { items, addItem } = useCart();
  const { toast } = useSite();
  const img = getProductImage(product.name, product.image_url);
  const sizes = sizesOf(product);
  const stock = stockOf(product);
  const soldOut = stock === 0;
  const inCart = countOf(items, product.id);
  const free = stock - inCart;

  const add = () => {
    if (sizes.length && !size) {
      toast("Choose a size before adding to the cart.");
      return;
    }
    addItem({ id: product.id, name: product.name, price: product.price, size: size || undefined, image_url: img }, quantity);
    toast(`${quantity} x ${product.name}${size ? ` (${size})` : ""} added to your cart.`);
    setQuantity(1);
    setSize("");
  };

  return (
    <article className="prod">
      <div className="pic">
        <img src={img} alt={product.name} loading="lazy" />
        <span className="tag">{product.category}</span>
        <span className="tag stock">{soldOut ? "Sold out" : "In stock"}</span>
      </div>
      <div className="pbd">
        <h3>{product.name}</h3>
        {product.description && <p style={{ color: "var(--dim)", fontSize: ".95rem" }}>{product.description}</p>}
        <div className="price">KES {product.price.toLocaleString()}</div>
        {sizes.length > 0 && (
          <div className="sizes" role="group" aria-label="Size">
            {sizes.map((s) => (
              <button key={s} type="button" aria-pressed={size === s} onClick={() => setSize(s)}>{s}</button>
            ))}
          </div>
        )}
        <div className="row" style={{ alignItems: "center" }}>
          <div className="qty">
            <button type="button" aria-label="Decrease quantity" onClick={() => setQuantity((q) => Math.max(1, q - 1))}>−</button>
            <span>{quantity}</span>
            <button type="button" aria-label="Increase quantity" disabled={quantity >= free} onClick={() => setQuantity((q) => q + 1)}>+</button>
          </div>
          <button type="button" className="btn go" disabled={quantity > free} onClick={add}>Add to cart</button>
        </div>
        {!soldOut && quantity >= free && (
          <p className="hint" role="status">Only {stock} left{inCart > 0 && (free > 0 ? `, and ${inCart} already in your cart` : ", and all of them are in your cart")}.</p>
        )}
      </div>
    </article>
  );
};

export default ProductCard;
