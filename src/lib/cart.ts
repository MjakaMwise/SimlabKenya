import { kes, sizesOf, stockOf, type Product } from "@/lib/shop";

export interface CartItem {
  id: string;
  name: string;
  price: number;
  quantity: number;
  size?: string;
  image_url: string;
}

/** What is known about a product: all of it from the product list, or a part from a refused order. */
export type ProductState = Partial<Product> & Pick<Product, "id">;

const text = (v: unknown) => (typeof v === "string" ? v : "");

/** Reads a saved cart. It can be months old or damaged, so only lines that make sense are taken over. */
export const parseCart = (saved: string | null): CartItem[] => {
  let lines: unknown;
  try {
    lines = JSON.parse(saved || "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(lines)) return [];

  const cart: CartItem[] = [];
  for (const line of lines) {
    const id = text(line?.id);
    const name = text(line?.name);
    const price = Number(line?.price);
    const quantity = Math.floor(Number(line?.quantity));
    if (!id || !name || !Number.isFinite(price) || price < 0 || !Number.isFinite(quantity) || quantity < 1) continue;
    const size = text(line.size) || undefined;
    const same = cart.find((i) => i.id === id && i.size === size);
    if (same) same.quantity += quantity;
    else cart.push({ id, name, price, quantity, size, image_url: text(line.image_url) || "/placeholder.svg" });
  }
  return cart;
};

/** How many of one product are in the cart, over all sizes together: that is how the shop counts its stock. */
export const countOf = (cart: CartItem[], id: string) =>
  cart.reduce((sum, i) => (i.id === id ? sum + i.quantity : sum), 0);

type Line = Pick<CartItem, "id" | "size" | "quantity">;
const sameLine = (a: Line, b: Line) => a.id === b.id && a.size === b.size;

/** Whether everything in `lines` is still in the cart. */
export const holds = (cart: CartItem[], lines: Line[]) =>
  lines.every((l) => cart.some((i) => sameLine(i, l) && i.quantity >= l.quantity));

/** The cart without `lines`: what was ordered goes, what was added meanwhile stays. */
export const without = (cart: CartItem[], lines: Line[]): CartItem[] =>
  cart
    .map((i) => ({ ...i, quantity: i.quantity - (lines.find((l) => sameLine(i, l))?.quantity ?? 0) }))
    .filter((i) => i.quantity > 0);

/** Rounded to whole cents, so that 3 x 0.10 is 0.30 and not 0.30000000000000004. */
export const totalOf = (cart: CartItem[]) =>
  Math.round(cart.reduce((sum, i) => sum + i.price * i.quantity, 0) * 100) / 100;

/**
 * Compares the cart with the shop as it is now. Returns the cart as it can be ordered, and one sentence for the buyer
 * per change. `complete` is false when `shop` holds only some products: then the others are left as they are.
 */
export const fitCart = (cart: CartItem[], shop: ProductState[], complete = true) => {
  const items: CartItem[] = [];
  const changes: string[] = [];

  for (const item of cart) {
    const label = item.size ? `${item.name} (${item.size})` : item.name;
    const say = (what: string) => changes.push(`${label}: ${what}`);
    const now = shop.find((p) => p.id === item.id);

    if (!now && !complete) {
      items.push(item);
      continue;
    }
    if (!now || now.is_available === false) {
      say("no longer in the shop, so we took it out of your cart.");
      continue;
    }

    if (now.has_sizes !== undefined) {
      const sizes = sizesOf(now);
      if (item.size && !sizes.includes(item.size)) {
        say("this size is no longer available, so we took it out of your cart. You can choose again in the shop.");
        continue;
      }
      if (!item.size && sizes.length) {
        say("this now comes in sizes, so we took it out of your cart. Please choose your size in the shop.");
        continue;
      }
    }

    const stock = stockOf(now);
    const free = stock - countOf(items, item.id);
    if (stock === 0) {
      say("sold out, so we took it out of your cart.");
      continue;
    }
    if (free <= 0) {
      say(`only ${stock} left in all sizes together, so we took this size out of your cart.`);
      continue;
    }

    const fitted = { ...item, quantity: Math.min(item.quantity, free) };
    if (fitted.quantity < item.quantity) {
      say(`only ${stock} left${free < stock ? " in all sizes together" : ""}, so we changed ${item.quantity} to ${fitted.quantity}.`);
    }
    const price = Number(now.price ?? item.price);
    if (Number.isFinite(price) && price !== item.price) {
      fitted.price = price;
      say(`the price is now ${kes(price)}. It was ${kes(item.price)}.`);
    }
    if (now.name && now.name !== item.name) {
      fitted.name = now.name;
      say(`this is now called ${now.name}.`);
    }
    items.push(fitted);
  }

  return { items, changes };
};

const SENT_KEY = "simlab-order-sent";

/** Notes in the browser that an order is on its way, and takes the note away once the shop has answered. */
export const noteOrderSent = (sent: boolean) => {
  try {
    if (sent) localStorage.setItem(SENT_KEY, String(Date.now()));
    else localStorage.removeItem(SENT_KEY);
  } catch { /* storage is blocked: there is no warning after a reload then */ }
};

/**
 * The note of an order that was sent in the last 24 hours and has no answer, or null. It was sent in another tab that is
 * still waiting, or the page was closed or reloaded before the answer came. Every order has its own note.
 */
export const unansweredOrder = () => {
  try {
    const note = localStorage.getItem(SENT_KEY);
    return Date.now() - Number(note) < 24 * 60 * 60 * 1000 ? note : null;
  } catch { return null; }
};
