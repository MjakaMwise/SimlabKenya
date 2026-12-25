import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "@/App";
import { answer, inCart, openShop, saveCart, savedCart } from "@/test/fakeShop";

let shop: ReturnType<typeof openShop>;

const open = (path: string) => {
  window.history.pushState(null, "", path);
  return render(<App />);
};

const fillIn = () => {
  fireEvent.change(screen.getByLabelText(/Full Name/), { target: { value: "Amina Test" } });
  fireEvent.change(screen.getByLabelText(/Email Address/), { target: { value: "amina@example.com" } });
  fireEvent.change(screen.getByLabelText(/Phone Number/), { target: { value: "+254 700 000 000" } });
  fireEvent.click(screen.getByRole("checkbox"));
};

/** The checkout with a filled-in form. */
const openCheckout = async () => {
  const view = open("/checkout");
  await screen.findByRole("button", { name: "Place order" });
  fillIn();
  return view;
};

const placeOrder = () => fireEvent.click(screen.getByRole("button", { name: "Place order" }));
const total = () => screen.getByText("Total").parentElement!.textContent;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  shop = openShop();
});
afterEach(() => vi.unstubAllGlobals());

describe("placing an order", () => {
  beforeEach(() => saveCart([inCart(shop.game, 2)]));

  it("shows the order number, empties the cart and sends what was on the screen", async () => {
    await openCheckout();
    placeOrder();
    expect(await screen.findByText("ORD-20270105-7K2MQ9")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/order-confirmation");
    expect(savedCart()).toEqual([]);
    expect(shop.orders).toHaveLength(1);
    expect(shop.orders[0]).toMatchObject({
      customer_name: "Amina Test", total_amount: 1000, items: [{ id: "game", name: "Card Game", price: 500, quantity: 2 }],
    });
  });

  it("still shows the number after a reload, also when the shop has closed", async () => {
    const view = await openCheckout();
    placeOrder();
    await screen.findByText("ORD-20270105-7K2MQ9");
    view.unmount();
    shop.open = false;
    render(<App />);
    expect(await screen.findByText("ORD-20270105-7K2MQ9")).toBeInTheDocument();
  });

  it("does not lead back to a checkout that can order again", async () => {
    open("/cart");
    fireEvent.click(await screen.findByRole("link", { name: "Checkout" }));
    await screen.findByRole("button", { name: "Place order" });
    fillIn();
    placeOrder();
    await screen.findByText("ORD-20270105-7K2MQ9");
    act(() => window.history.back());
    expect(await screen.findByText("Your cart is empty")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/cart");
    act(() => window.history.forward());
    expect(await screen.findByText("ORD-20270105-7K2MQ9")).toBeInTheDocument();
    expect(shop.orders).toHaveLength(1);
  });

  it("sends one order for a double click, and for leaving and coming back while it is on its way", async () => {
    let arrive = (_: Response) => {};
    shop.onOrder = () => new Promise((done) => { arrive = done; });
    await openCheckout();
    const button = screen.getByRole("button", { name: "Place order" });
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.submit(button.closest("form")!);
    await waitFor(() => expect(shop.orders).toHaveLength(1));

    fireEvent.click(screen.getByRole("link", { name: "Back to cart" }));
    fireEvent.click(await screen.findByRole("link", { name: "Checkout" }));
    const again = await screen.findByRole("button", { name: "Placing order..." });
    expect(again).toBeDisabled();
    fillIn();
    fireEvent.submit(again.closest("form")!);

    await act(async () => arrive(answer(201, { order_number: "ORD-20270105-ABCDEF" })));
    expect(await screen.findByText("ORD-20270105-ABCDEF")).toBeInTheDocument();
    expect(shop.orders).toHaveLength(1);
  });

  it("cannot be ordered again in another tab", async () => {
    await openCheckout();
    saveCart([]);
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "simlab-cart" })); });
    expect(screen.getByText("Your cart is empty")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Place order" })).toBeNull();
  });

  /** An order that is answered when the test says so. */
  const holdOrder = () => {
    let arrive = (_: Response) => {};
    shop.onOrder = () => new Promise((done) => { arrive = done; });
    return (response = answer(201, { order_number: "ORD-20270105-7K2MQ9" })) => act(async () => arrive(response));
  };
  const addInShop = async (name: string) => {
    fireEvent.click(within(document.querySelector(".crumbs") as HTMLElement).getByRole("link", { name: "Shop" }));
    const card = within((await screen.findByRole("heading", { name })).closest("article")!);
    if (name === "Lab Coat") fireEvent.click(card.getByRole("button", { name: "M" }));
    fireEvent.click(card.getByRole("button", { name: "Add to cart" }));
  };

  it("asks first when the same cart was just ordered in another tab and has no answer yet", async () => {
    await openCheckout();
    localStorage.setItem("simlab-order-sent", String(Date.now()));
    placeOrder();
    expect(await screen.findByRole("alert")).toHaveTextContent(/another tab/);
    expect(shop.orders).toHaveLength(0);
    placeOrder(); // the buyer knows now, and still wants to order
    await screen.findByText("ORD-20270105-7K2MQ9");
    expect(shop.orders).toHaveLength(1);
  });

  it("sends nothing when the order arrived in another tab while this one was still asking the shop", async () => {
    await openCheckout();
    placeOrder();
    saveCart([]);
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "simlab-cart" })); });
    expect(await screen.findByText("Your cart is empty")).toBeInTheDocument();
    await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    expect(shop.orders).toHaveLength(0);
  });

  it("leaves in the cart what was added while the order was on its way", async () => {
    const arrive = holdOrder();
    await openCheckout();
    placeOrder();
    await waitFor(() => expect(shop.orders).toHaveLength(1));
    await addInShop("Lab Coat");
    await arrive();
    await screen.findByText("ORD-20270105-7K2MQ9");
    expect(savedCart()).toMatchObject([{ id: "coat", size: "M", quantity: 1 }]);
    expect(shop.orders[0].items).toMatchObject([{ id: "game", quantity: 2 }]);
  });

  it("leaves one more of the same product in the cart, and also after a refused order", async () => {
    let arrive = holdOrder();
    await openCheckout();
    placeOrder();
    await waitFor(() => expect(shop.orders).toHaveLength(1));
    await addInShop("Lab Coat");
    shop.game.price = 600;
    await arrive(answer(409, { error: "Changed.", code: "price_changed", items: [{ id: "game", price: 600 }] }));
    await waitFor(() => expect(savedCart()).toMatchObject([{ id: "game", price: 600, quantity: 2 }, { id: "coat" }]));

    arrive = holdOrder();
    act(() => { window.history.pushState(null, "", "/checkout"); window.dispatchEvent(new PopStateEvent("popstate")); });
    await screen.findByRole("button", { name: "Place order" });
    fillIn();
    placeOrder();
    await waitFor(() => expect(shop.orders).toHaveLength(2));
    await addInShop("Card Game");
    await arrive();
    await screen.findByText("ORD-20270105-7K2MQ9");
    expect(savedCart()).toMatchObject([{ id: "game", quantity: 1 }]);
  });

  it("sends an address only with a delivery", async () => {
    await openCheckout();
    fireEvent.click(screen.getByRole("button", { name: /Delivery to my address/ }));
    placeOrder();
    expect(shop.orders).toHaveLength(0); // the address is missing
    fireEvent.click(screen.getByRole("button", { name: /Within Mombasa/ }));
    fireEvent.change(screen.getByLabelText(/Delivery Address/), { target: { value: "Test Street 1" } });
    fireEvent.click(screen.getByRole("button", { name: /Pickup/ }));
    placeOrder();
    await screen.findByText("ORD-20270105-7K2MQ9");
    expect(shop.orders[0].delivery_address).toBeUndefined();
    expect(shop.orders[0].delivery_location).toBeUndefined();
  });

  it("does not send anything until the form is complete", async () => {
    open("/checkout");
    fireEvent.click(await screen.findByRole("button", { name: "Place order" }));
    await screen.findByText(/must accept the terms/);
    expect(shop.orders).toHaveLength(0);
  });
});

describe("a cart that no longer fits the shop", () => {
  it("shows a price that changed since, and orders only after the buyer has seen it", async () => {
    saveCart([inCart(shop.game, 2)]);
    await openCheckout();
    shop.game.price = 650;
    placeOrder();
    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent(/650.*500/);
    expect(notice).toHaveTextContent("1,300");
    expect(total()).toContain("1,300");
    expect(shop.orders).toHaveLength(0);
    expect(screen.queryByText(/not confirmed/)).toBeNull(); // on a phone it would cover the button

    placeOrder();
    await screen.findByText("ORD-20270105-7K2MQ9");
    expect(shop.orders[0]).toMatchObject({ total_amount: 1300, items: [{ price: 650, quantity: 2 }] });
  });

  // The shop can also change in the moment between looking and ordering: then the order itself is refused.
  const refuse = (code: string, items: unknown[], change: () => void) => {
    shop.onOrder = () => {
      change();
      shop.onOrder = () => answer(201, { order_number: "ORD-20270105-7K2MQ9" });
      return answer(409, { error: "Your cart has changed.", code, items });
    };
  };
  const now = (p: { id: string; name: string; price: number; stock_quantity: number; is_available: boolean }, change = {}) =>
    ({ id: p.id, name: p.name, price: p.price, stock_quantity: p.stock_quantity, is_available: p.is_available, ...change });

  it.each<[string, () => void, RegExp, object[]]>([
    ["price_changed", () => refuse("price_changed", [now(shop.game, { price: 700 })], () => { shop.game.price = 700; }),
      /Card Game.*700/, [{ id: "game", price: 700, quantity: 2 }, { id: "coat", size: "M" }]],
    ["out_of_stock", () => refuse("out_of_stock", [now(shop.game, { stock_quantity: 1 })], () => { shop.game.stock_quantity = 1; }),
      /Card Game.*only 1 left/, [{ id: "game", quantity: 1 }, { id: "coat", size: "M" }]],
    ["out_of_stock, none left", () => refuse("out_of_stock", [now(shop.game, { stock_quantity: 0 })], () => { shop.game.stock_quantity = 0; }),
      /Card Game.*sold out/, [{ id: "coat", size: "M" }]],
    ["unavailable", () => refuse("unavailable", [{ id: "game", is_available: false }], () => { shop.products = [shop.coat]; }),
      /Card Game.*no longer in the shop/, [{ id: "coat", size: "M" }]],
    ["size_unavailable", () => refuse("size_unavailable", [now(shop.coat)], () => { shop.coat.available_sizes = ["S"]; }),
      /Lab Coat \(M\).*size/, [{ id: "game", quantity: 2 }]],
  ])("explains a refused order (%s), corrects the cart and lets the buyer order again", async (_code, setUp, message, left) => {
    setUp();
    saveCart([inCart(shop.game, 2), inCart(shop.coat, 1, "M")]);
    await openCheckout();
    placeOrder();
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(window.location.pathname).toBe("/checkout");
    expect(savedCart()).toHaveLength(left.length);
    expect(savedCart()).toMatchObject(left);

    placeOrder();
    expect(await screen.findByText("ORD-20270105-7K2MQ9")).toBeInTheDocument();
    expect(shop.orders).toHaveLength(2);
    expect(shop.orders[1].items).toMatchObject(left);
  });

  it("uses what the refusal says when the product list cannot be loaded any more", async () => {
    refuse("price_changed", [now(shop.game, { price: 700 })], () => { shop.reachable = false; });
    saveCart([inCart(shop.game, 1), inCart(shop.coat, 1, "M")]);
    await openCheckout();
    placeOrder();
    expect(await screen.findByRole("alert")).toHaveTextContent(/Card Game.*700/);
    expect(savedCart()).toMatchObject([{ id: "game", price: 700 }, { id: "coat" }]);
  });

  it("shows the shop's own sentence when the refusal does not say what changed", async () => {
    refuse("something_new", [], () => {});
    saveCart([inCart(shop.game, 1)]);
    await openCheckout();
    placeOrder();
    expect(await screen.findByRole("alert")).toHaveTextContent("Your cart has changed.");
    expect(savedCart()).toHaveLength(1);
  });

  it("says why the cart is empty when nothing in it is sold any more", async () => {
    saveCart([{ ...inCart(shop.game, 1), id: "from-last-year", name: "Old Kit" }]);
    open("/checkout");
    expect(await screen.findByText("Your cart is empty")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Old Kit");
    expect(savedCart()).toEqual([]);
  });
});

describe("an order that does not go through", () => {
  beforeEach(() => saveCart([inCart(shop.game, 1)]));

  it("shows the reason and keeps the cart when there were too many orders", async () => {
    shop.onOrder = () => answer(429, { error: "Too many orders. Please try again in an hour." });
    await openCheckout();
    placeOrder();
    expect(await screen.findByRole("alert")).toHaveTextContent("Please try again in an hour.");
    expect(savedCart()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Place order" })).toBeEnabled();
  });

  it("tells a buyer who has left the checkout meanwhile", async () => {
    let arrive = (_: Response) => {};
    shop.onOrder = () => new Promise((done) => { arrive = done; });
    await openCheckout();
    placeOrder();
    await waitFor(() => expect(shop.orders).toHaveLength(1));
    fireEvent.click(screen.getByRole("link", { name: "Back to cart" }));
    await act(async () => arrive(answer(429, { error: "Too many orders." })));
    expect(await screen.findByText(/not confirmed/)).toBeInTheDocument();
    expect(savedCart()).toHaveLength(1);
  });

  it("sends nothing when the shop cannot be reached", async () => {
    await openCheckout();
    shop.reachable = false;
    placeOrder();
    expect(await screen.findByRole("alert")).toHaveTextContent(/nothing was ordered/);
    expect(shop.orders).toHaveLength(0);
  });

  it("keeps the cart when the shop has just closed", async () => {
    await openCheckout();
    shop.open = false;
    placeOrder();
    expect(await screen.findByRole("alert")).toHaveTextContent(/closed/);
    expect(savedCart()).toHaveLength(1);
    expect(shop.orders).toHaveLength(0);
  });

  it.each<[string, () => Response]>([
    ["the connection breaks", () => { throw new TypeError("Failed to fetch"); }],
    ["the server fails", () => answer(502, "<html>Bad gateway</html>")],
    ["the answer cannot be read", () => answer(200, "<html></html>")],
  ])("warns that the order may have arrived when %s, also after a reload", async (_what, failure) => {
    shop.onOrder = failure;
    const view = await openCheckout();
    placeOrder();
    expect(await screen.findByRole("alert")).toHaveTextContent(/cannot tell whether it arrived/);
    view.unmount();

    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/cannot tell whether it arrived/);
    shop.onOrder = () => answer(201, { order_number: "ORD-20270105-7K2MQ9" });
    fillIn();
    placeOrder();
    await screen.findByText("ORD-20270105-7K2MQ9");

    saveCart([inCart(shop.game, 1)]);
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "simlab-cart" })); });
    act(() => { window.history.pushState(null, "", "/checkout"); window.dispatchEvent(new PopStateEvent("popstate")); });
    await screen.findByRole("button", { name: "Place order" });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the confirmation page", () => {
  it.each(["/order-confirmation", "/order-confirmation?order=", "/order-confirmation?order=Call+this+number+to+win"])(
    "does not claim an order for %s", async (path) => {
      open(path);
      expect(await screen.findByText(/no order number in this link/)).toBeInTheDocument();
      expect(screen.queryByText("Order Placed")).toBeNull();
      expect(screen.queryByText(/to win/)).toBeNull();
    });
});

describe("the cart page", () => {
  it.each(["{not json", "null", '"text"', '{"a":1}', '[null,5,{"id":"game"}]'])("opens with a damaged cart (%s)", async (saved) => {
    saveCart(saved);
    open("/cart");
    expect(await screen.findByText("Your cart is empty")).toBeInTheDocument();
  });

  it("corrects an old cart, says what changed and shows the new total", async () => {
    saveCart([{ ...inCart(shop.game, 1), price: 400 }, { ...inCart(shop.game, 1), id: "old", name: "Old Kit" }]);
    open("/cart");
    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent(/Card Game.*500.*400/);
    expect(notice).toHaveTextContent("Old Kit");
    expect(total()).toContain("500");
    expect(savedCart()).toMatchObject([{ id: "game", price: 500 }]);
  });

  it("keeps the cart when the shop gives no answer", async () => {
    saveCart([inCart(shop.game, 1)]);
    vi.mocked(fetch).mockImplementation(async (path) => {
      if (path === "/api/settings") return answer(200, { shop_enabled: true });
      throw new TypeError("Failed to fetch");
    });
    open("/cart");
    expect(await screen.findByText("Card Game")).toBeInTheDocument();
    expect(savedCart()).toHaveLength(1);
  });

  it("does not go above the stock, which all sizes share", async () => {
    saveCart([inCart(shop.coat, 1, "S"), inCart(shop.coat, 1, "M")]);
    open("/cart");
    await screen.findByText("Size: M");
    const more = () => screen.getAllByRole("button", { name: "Increase quantity" });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/products"));
    fireEvent.click(more()[0]);
    await waitFor(() => expect(more()[0]).toBeDisabled());
    expect(more()[1]).toBeDisabled();
    fireEvent.click(more()[1]);
    expect(savedCart().map((i) => i.quantity)).toEqual([2, 1]);
  });
});

describe("the shop page", () => {
  const card = async (name: string) => within((await screen.findByRole("heading", { name })).closest("article")!);

  it("lets nobody add more than there is, counting what is already in the cart", async () => {
    saveCart([inCart(shop.coat, 1, "S")]);
    open("/shop");
    const coat = await card("Lab Coat");
    const more = coat.getByRole("button", { name: "Increase quantity" });
    for (let i = 0; i < 5; i++) fireEvent.click(more);
    expect(more).toBeDisabled();
    fireEvent.click(coat.getByRole("button", { name: "M" }));
    fireEvent.click(coat.getByRole("button", { name: "Add to cart" }));
    expect(savedCart().map((i) => [i.size, i.quantity])).toEqual([["S", 1], ["M", 2]]);
    fireEvent.click(coat.getByRole("button", { name: "M" }));
    expect(coat.getByRole("button", { name: "Add to cart" })).toBeDisabled();
  });

  it("does not sell what is sold out", async () => {
    shop.game.stock_quantity = 0;
    open("/shop");
    const game = await card("Card Game");
    expect(game.getByText("Sold out")).toBeInTheDocument();
    expect(game.getByRole("button", { name: "Add to cart" })).toBeDisabled();
  });

  it("tells a shop that is closed from one that gives no answer", async () => {
    shop.open = false;
    open("/shop").unmount();
    open("/shop");
    expect(await screen.findByText("The shop is closed")).toBeInTheDocument();
    expect(within(screen.getByRole("contentinfo")).queryByRole("link", { name: "Shop" })).toBeNull();
  });

  it("offers to try again when the shop gives no answer", async () => {
    shop.reachable = false;
    open("/shop");
    const again = await screen.findByRole("button", { name: "Try again" });
    shop.reachable = true;
    fireEvent.click(again);
    expect(await screen.findByRole("heading", { name: "Card Game" })).toBeInTheDocument();
  });
});
