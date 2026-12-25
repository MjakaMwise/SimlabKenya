import { createContext, useCallback, useContext, useState, useEffect, useRef, ReactNode } from "react";
import { parseCart, totalOf, without, type CartItem } from "@/lib/cart";

interface CartContextType {
  items: CartItem[];
  /** Replaces the whole cart, after it was compared with the shop. */
  setItems: (items: CartItem[]) => void;
  addItem: (item: Omit<CartItem, "quantity">, quantity?: number) => void;
  removeItem: (id: string, size?: string) => void;
  updateQuantity: (id: string, quantity: number, size?: string) => void;
  /** Takes what was ordered out of the cart. */
  removeOrdered: (ordered: CartItem[]) => void;
  /** The cart as it is now, for work that takes a while: `items` is the cart as it was when that began. */
  currentItems: () => CartItem[];
  getItemCount: () => number;
  getTotal: () => number;
  /** True while an order is on its way. Kept here, so leaving the checkout and coming back cannot send it twice. */
  placing: boolean;
  setPlacing: (placing: boolean) => void;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

const CART_STORAGE_KEY = "simlab-cart";

const readCart = () => {
  try { return parseCart(localStorage.getItem(CART_STORAGE_KEY)); } catch { return []; /* storage is blocked */ }
};

export const CartProvider = ({ children }: { children: ReactNode }) => {
  const [items, setItems] = useState<CartItem[]>(readCart);
  const [placing, setPlacing] = useState(false);
  const latest = useRef(items);
  latest.current = items;
  const currentItems = useCallback(() => latest.current, []);

  useEffect(() => {
    try { localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items)); } catch { /* the cart then lasts as long as this page */ }
  }, [items]);

  // Follow changes made in another tab: a cart that was ordered there must not be ordered again here.
  useEffect(() => {
    const follow = (e: StorageEvent) => {
      if (e.key === CART_STORAGE_KEY || e.key === null) setItems(readCart());
    };
    window.addEventListener("storage", follow);
    return () => window.removeEventListener("storage", follow);
  }, []);

  const addItem = (item: Omit<CartItem, "quantity">, quantity = 1) => {
    setItems((prev) => {
      const same = (i: CartItem) => i.id === item.id && i.size === item.size;
      return prev.some(same)
        ? prev.map((i) => (same(i) ? { ...i, quantity: i.quantity + quantity } : i))
        : [...prev, { ...item, quantity }];
    });
  };

  const removeItem = (id: string, size?: string) => {
    setItems((prev) =>
      prev.filter((item) => !(item.id === id && item.size === size))
    );
  };

  const updateQuantity = (id: string, quantity: number, size?: string) => {
    if (quantity < 1) {
      removeItem(id, size);
      return;
    }

    setItems((prev) =>
      prev.map((item) =>
        item.id === id && item.size === size ? { ...item, quantity } : item
      )
    );
  };

  const removeOrdered = (ordered: CartItem[]) => {
    setItems((prev) => without(prev, ordered));
  };

  const getItemCount = () => {
    return items.reduce((sum, item) => sum + item.quantity, 0);
  };

  const getTotal = () => totalOf(items);

  return (
    <CartContext.Provider
      value={{
        items,
        setItems,
        addItem,
        removeItem,
        updateQuantity,
        removeOrdered,
        currentItems,
        getItemCount,
        getTotal,
        placing,
        setPlacing,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error("useCart must be used within a CartProvider");
  }
  return context;
};
