import { countOf, fitCart, parseCart, totalOf, type CartItem } from "./cart";

const game: CartItem = { id: "game", name: "Card Game", price: 500, quantity: 2, size: undefined, image_url: "/game.jpg" };
const coat = (size: string, quantity: number): CartItem => ({ id: "coat", name: "Lab Coat", price: 1500, quantity, size, image_url: "/coat.jpg" });

const shopGame = { id: "game", name: "Card Game", price: 500, has_sizes: false, available_sizes: null, stock_quantity: 10, is_available: true };
const shopCoat = { id: "coat", name: "Lab Coat", price: 1500, has_sizes: true, available_sizes: ["M", "L"], stock_quantity: 3, is_available: true };

describe("parseCart", () => {
  it("reads back what was saved", () => {
    expect(parseCart(JSON.stringify([game, coat("M", 1)]))).toEqual([game, coat("M", 1)]);
  });

  it.each([null, "", "{not json", "null", "5", '"text"', '{"items":[]}'])("gives an empty cart for %j", (saved) => {
    expect(parseCart(saved)).toEqual([]);
  });

  it("drops damaged lines and keeps the good ones", () => {
    const bad = [null, 7, "x", {}, { ...game, id: 5 }, { ...game, name: "" }, { ...game, price: "abc" }, { ...game, price: -1 }, { ...game, quantity: 0 }, { ...game, quantity: null }];
    expect(parseCart(JSON.stringify([...bad, game]))).toEqual([game]);
    expect(parseCart('[{"id":"game","name":"Card Game","price":500,"quantity":1e999}]')).toEqual([]);
  });

  it("adds up lines for the same product and size", () => {
    const cart = parseCart(JSON.stringify([coat("M", 1), coat("L", 1), coat("M", 2), { ...game, size: null }, { ...game, size: "" }]));
    expect(cart.map((i) => [i.id, i.size, i.quantity])).toEqual([["coat", "M", 3], ["coat", "L", 1], ["game", undefined, 4]]);
  });
});

describe("fitCart", () => {
  it("leaves a cart that fits exactly as it is", () => {
    const cart = [game, coat("M", 2), coat("L", 1)];
    expect(fitCart(cart, [shopGame, shopCoat])).toEqual({ items: cart, changes: [] });
  });

  it("takes over a new price and names both prices", () => {
    const { items, changes } = fitCart([game], [{ ...shopGame, price: 650 }]);
    expect(items).toEqual([{ ...game, price: 650 }]);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatch(/Card Game.*650.*500/);
  });

  it("takes out what is sold out, gone, hidden or no longer made in that size", () => {
    const cart = [game, coat("S", 1)];
    expect(fitCart(cart, [{ ...shopGame, stock_quantity: 0 }, shopCoat]).items).toEqual([]);
    expect(fitCart([game], []).items).toEqual([]);
    expect(fitCart([game], [{ ...shopGame, is_available: false }]).items).toEqual([]);
    expect(fitCart(cart, [{ ...shopGame, stock_quantity: 0 }, shopCoat]).changes).toHaveLength(2);
  });

  it("asks for a size when a product has sizes now, and drops one it no longer has", () => {
    expect(fitCart([game], [{ ...shopGame, has_sizes: true, available_sizes: ["M"] }]).items).toEqual([]);
    expect(fitCart([coat("M", 1)], [{ ...shopCoat, has_sizes: false, available_sizes: null }]).items).toEqual([]);
  });

  it.each<[string[] | null]>([[null], [[]]])("does not sell a product that comes in sizes while no size is listed (%j)", (available_sizes) => {
    const shop = [{ ...shopGame, has_sizes: true, available_sizes }];
    expect(fitCart([game], shop).items).toEqual([]);
    expect(fitCart([{ ...game, size: "M" }], shop).items).toEqual([]);
  });

  it("lowers the quantity to what is left, over all sizes together", () => {
    const { items, changes } = fitCart([coat("M", 2), coat("L", 2)], [shopCoat]);
    expect(items.map((i) => i.quantity)).toEqual([2, 1]);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatch(/L.*only 3 left/);
    expect(fitCart([coat("M", 3), coat("L", 1)], [shopCoat]).items).toEqual([coat("M", 3)]);
  });

  it("mentions a new name, because it may be another product now", () => {
    const { items, changes } = fitCart([{ ...game, name: "Calendar 2026" }], [{ ...shopGame, name: "Calendar 2027" }]);
    expect(items[0].name).toBe("Calendar 2027");
    expect(changes[0]).toMatch(/2026.*2027/);
  });

  it("does not limit a product whose stock the shop does not tell", () => {
    expect(fitCart([game], [{ ...shopGame, stock_quantity: undefined }])).toEqual({ items: [game], changes: [] });
  });

  it("judges only the products it was told about when the list is not complete", () => {
    const { items, changes } = fitCart([game, coat("M", 1)], [{ id: "coat", is_available: false }], false);
    expect(items).toEqual([game]);
    expect(changes).toHaveLength(1);
  });

  it("does not change the cart it was given", () => {
    const cart = Object.freeze([Object.freeze({ ...game })]) as CartItem[];
    expect(() => fitCart(cart, [{ ...shopGame, price: 1, stock_quantity: 1 }])).not.toThrow();
  });
});

it("counts a product over all its sizes and keeps totals to whole cents", () => {
  expect(countOf([coat("M", 2), coat("L", 1), game], "coat")).toBe(3);
  expect(totalOf([{ ...game, price: 0.1, quantity: 3 }])).toBe(0.3);
});
