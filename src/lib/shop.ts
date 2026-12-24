/* What the shop sells. The API is the only source: every page asks again when it opens. */

// Pictures bundled with the site, used until an admin uploads one for the product
import wallClockImg from "@/assets/products/wall-clock.jpg";
import labCoatImg from "@/assets/products/lab-coat.jpg";
import sweatshirtImg from "@/assets/products/sweatshirt.jpg";
import cardGameImg from "@/assets/products/element-fusion-game.jpg";
import calendarImg from "@/assets/products/calendar-2026.png";

const productImageMap: Record<string, string> = {
  "wall clock": wallClockImg,
  "clock": wallClockImg,
  "lab coat": labCoatImg,
  "labcoat": labCoatImg,
  "sweatshirt": sweatshirtImg,
  "hoodie": sweatshirtImg,
  "sweater": sweatshirtImg,
  "card game": cardGameImg,
  "element fusion": cardGameImg,
  "calendar": calendarImg,
};

// An uploaded picture always wins over the bundled one
export const getProductImage = (productName: string, uploadedUrl: string): string => {
  if (uploadedUrl && uploadedUrl !== "/placeholder.svg") return uploadedUrl;
  const lowerName = productName.toLowerCase();
  for (const [keyword, imgSrc] of Object.entries(productImageMap)) {
    if (lowerName.includes(keyword)) return imgSrc;
  }
  return uploadedUrl || "/placeholder.svg";
};

export interface Product {
  id: string;
  name: string;
  description: string;
  price: number;
  category: string;
  has_sizes: boolean;
  available_sizes: string[] | null;
  stock_quantity: number;
  is_available: boolean;
  image_url: string;
}

export const kes = (amount: number) => `KES ${amount.toLocaleString()}`;

/** The sizes a buyer has to choose from; empty for a product without sizes. */
export const sizesOf = (p: Partial<Pick<Product, "has_sizes" | "available_sizes">>) => (p.has_sizes && p.available_sizes) || [];

/**
 * How many can still be ordered, over all sizes together. No number from the shop means no limit. A product that comes
 * in sizes cannot be ordered while no size is listed.
 */
export const stockOf = (p: Partial<Pick<Product, "stock_quantity" | "has_sizes" | "available_sizes">>) => {
  if (p.has_sizes && !sizesOf(p).length) return 0;
  return typeof p.stock_quantity === "number" ? Math.max(0, p.stock_quantity) : Infinity;
};

const getJson = async (path: string) => {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return res.json();
};

/** The products as they are now, or `null` while the shop is closed. Throws when the shop cannot be reached. */
export const loadProducts = async (): Promise<Product[] | null> => {
  const list = await getJson("/api/products");
  if (!Array.isArray(list)) throw new Error("/api/products did not answer with a list");
  if (list.length) return list;
  // a closed shop also answers with an empty list
  return (await getJson("/api/settings")).shop_enabled ? [] : null;
};
