import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "@/App";
import { LEGAL, PHONE } from "@/site/data";
import { answer, inCart, openShop, saveCart } from "@/test/fakeShop";

let shop: ReturnType<typeof openShop>;

const open = (path: string) => {
  window.history.pushState(null, "", path);
  return render(<App />);
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  shop = openShop();
});
afterEach(() => vi.unstubAllGlobals());

describe("terms and privacy policy", () => {
  it.each([["terms and conditions", "Terms and Conditions"], ["privacy policy", "Privacy Policy"]])(
    "can be read from the checkout and from the footer: %s", async (link, title) => {
      saveCart([inCart(shop.game, 1)]);
      const view = open("/checkout");
      const path = (await screen.findByRole("link", { name: link })).getAttribute("href")!;
      const footer = within(screen.getByRole("contentinfo"));
      expect(footer.getByRole("link", { name: new RegExp(link, "i") })).toHaveAttribute("href", path);
      view.unmount();
      open(path);
      expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
      expect(document.title.toLowerCase()).toContain(link);
    });

  it("shows what SIM-Lab fills in, and no gap while it is empty", () => {
    const rule = "This is the rule for returns.";
    const view = open("/terms");
    expect(screen.queryByText(new RegExp(rule))).toBeNull();
    view.unmount();
    LEGAL.returns = rule;
    open("/terms");
    expect(screen.getByText(new RegExp(rule))).toBeInTheDocument();
    LEGAL.returns = "";
  });
});

describe("the Ocean Shujaa registration", () => {
  const step = () => screen.getByText(/Step \d+ of \d+/).textContent!.match(/Step (\d+) of (\d+)/)!.slice(1).map(Number);
  const next = (value: string) => {
    fireEvent.change(document.querySelector(".rw-input")!, { target: { value } });
    fireEvent.submit(document.querySelector("form")!);
  };
  const answers = () => {
    next("Coast Science Club");
    next("12");
    fireEvent.click(screen.getByRole("radio", { name: "College" }));
    next("Test College");
    next("Amina Test");
    next("0700000000");
    next("amina@example.com");
  };

  it("counts the steps from the first to the last screen", () => {
    open("/oceanshujaaregistration");
    const [first, total] = step();
    expect(first).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: /^Group/ }));
    expect(step()).toEqual([2, total]);
    answers();
    expect(step()).toEqual([total, total]);
  });

  it("starts at step 1 when the link already says who registers", () => {
    open("/oceanshujaaregistration?type=group");
    const [first, total] = step();
    expect(first).toBe(1);
    answers();
    expect(step()).toEqual([total, total]);
  });

  it("tells whom to call when it cannot be sent", async () => {
    open("/oceanshujaaregistration?type=group");
    answers();
    shop.reachable = false;
    fireEvent.submit(document.querySelector("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent(PHONE);
  });
});

it("says why an abstract was refused", async () => {
  open("/abstract");
  const fill = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fill(/Name of School/, "Test School");
  fill(/Student 1 name/, "Amina Test");
  fill(/^Teacher or Patron/, "Juma Test");
  fill(/Patron Email/, "juma@example.com");
  fill(/Patron Phone/, "0700000000");
  fill(/Title of Project/, "Clean water");
  fill(/Project Category/, "Chemistry");
  fill(/Brief Description/, "We test how sand and charcoal clean water.");
  fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [new File(["text"], "abstract.pdf", { type: "application/pdf" })] } });
  vi.mocked(fetch).mockImplementation(async () => answer(429, { error: "Too many abstracts from here. Please try again in an hour." }));
  fireEvent.click(screen.getByRole("button", { name: "Submit abstract" }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("try again in an hour"));
});
