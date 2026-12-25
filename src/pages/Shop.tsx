import { useCallback, useEffect, useState } from "react";
import { PageHead } from "@/site/ui";
import ProductCard from "@/components/shop/ProductCard";
import ShopUnreachable from "@/components/shop/ShopUnreachable";
import { loadProducts, type Product } from "@/lib/shop";

const Shop = () => {
  const [products, setProducts] = useState<Product[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  const load = useCallback(() => {
    setState("loading");
    loadProducts()
      .then((list) => { setProducts(list ?? []); setState("ready"); })
      .catch((e) => { console.error("Error fetching products:", e); setState("failed"); });
  }, []);

  useEffect(load, [load]);

  const categories = [...new Set(products.map((p) => p.category))];

  return (
    <>
      <PageHead title="SIM-Lab Shop" sub="Educational games, merchandise and science resources." />
      <section className="sec">
        <div className="wrap">
          {state === "loading" ? (
            <div className="shop-state"><p>Loading products...</p></div>
          ) : state === "failed" ? (
            <ShopUnreachable retry={load} />
          ) : categories.length === 0 ? (
            <div className="shop-state"><p>No products are available right now. Please check back soon.</p></div>
          ) : (
            categories.map((c) => (
              <div key={c}>
                <h2 className="shop-cat">{c}</h2>
                <div className="shop-grid">
                  {products.filter((p) => p.category === c).map((p) => <ProductCard key={p.id} product={p} />)}
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </>
  );
};

export default Shop;
