import { useCallback, useEffect, useRef, useState } from "react";
import { useCart } from "@/hooks/useCart";
import { fitCart, type CartItem, type ProductState } from "@/lib/cart";
import { loadProducts, type Product } from "@/lib/shop";

/**
 * Compares the cart with the shop when a page opens, and whenever that page calls `check`. A cart that no longer fits is
 * corrected; `changes` then holds one sentence per change for the buyer. `products` is null until the shop has answered.
 */
export const useCartCheck = () => {
  const { items, setItems } = useCart();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [changes, setChanges] = useState<string[]>([]);
  const checked = useRef(false);
  const latest = useRef(items);
  useEffect(() => { latest.current = items; }, [items]);

  /** Returns true when the cart had to be changed. */
  const check = useCallback((cart: CartItem[], shop: ProductState[], complete = true) => {
    const fit = fitCart(cart, shop, complete);
    checked.current = true;
    setChanges(fit.changes);
    if (fit.changes.length) setItems(fit.items);
    return fit.changes.length > 0;
  }, [setItems]);

  useEffect(() => {
    let left = false;
    loadProducts()
      .then((list) => {
        if (left || !list) return;
        setProducts(list);
        // a slow first answer must not undo a newer check
        if (!checked.current) check(latest.current, list);
      })
      .catch(() => { /* no answer: the cart stays as it is, the checkout asks again before it orders */ });
    return () => { left = true; };
  }, [check]);

  return { products, changes, check };
};
