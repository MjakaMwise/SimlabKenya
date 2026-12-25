import type { CartItem } from "@/lib/cart";
import type { Product } from "@/lib/shop";

/** What the page sent with an order. */
interface SentOrder {
  customer_name: string;
  delivery_location?: string;
  delivery_address?: string;
  items: { id: string; name: string; price: number; quantity: number; size?: string }[];
  total_amount: number;
}

export const answer = (status: number, body: unknown) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

const product = (p: Partial<Product>): Product => ({
  id: "", name: "", description: "", price: 500, category: "Merchandise", has_sizes: false, available_sizes: null,
  stock_quantity: 10, is_available: true, image_url: "/placeholder.svg", ...p,
});

/** Stands in for the API: a shop with a card game and a lab coat, and what a test makes of it. */
export const openShop = () => {
  const shop = {
    open: true,
    reachable: true,
    game: product({ id: "game", name: "Card Game", price: 500 }),
    coat: product({ id: "coat", name: "Lab Coat", price: 1500, has_sizes: true, available_sizes: ["S", "M"], stock_quantity: 3 }),
    /** The products on show; a test can take one away. */
    products: [] as Product[],
    /** Every order that was sent, also the refused ones. */
    orders: [] as SentOrder[],
    /** The answer to an order. */
    onOrder: (): Response | Promise<Response> => answer(201, { order_number: "ORD-20270105-7K2MQ9" }),
  };
  shop.products = [shop.game, shop.coat];

  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (!shop.reachable) throw new TypeError("Failed to fetch");
    if (path === "/api/settings") return answer(200, { shop_enabled: shop.open });
    if (path === "/api/products") return answer(200, shop.open ? shop.products.filter((p) => p.is_available) : []);
    if (path === "/api/orders" && init?.method === "POST") {
      shop.orders.push(JSON.parse(String(init.body)));
      return shop.onOrder();
    }
    return answer(404, { error: "Not found" });
  }));
  return shop;
};

export const inCart = (p: Product, quantity = 1, size?: string): CartItem =>
  ({ id: p.id, name: p.name, price: p.price, quantity, size, image_url: p.image_url });

export const saveCart = (cart: unknown) =>
  localStorage.setItem("simlab-cart", typeof cart === "string" ? cart : JSON.stringify(cart));

export const savedCart = (): CartItem[] => JSON.parse(localStorage.getItem("simlab-cart") ?? "null");
