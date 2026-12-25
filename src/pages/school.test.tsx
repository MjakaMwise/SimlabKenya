import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "@/App";
import { answer } from "@/test/fakeShop";

const SCHOOL = {
  id: "s1", name: "Test School", schoolType: "mixed", county: "Mombasa", adminName: "Amina Test", adminEmail: "amina@example.com",
  adminPhone: "0700000000", status: "pending",
};

/** The portal of a school that is signed in, with a stand-in for the API. */
const openPortal = async () => {
  const api = { signedIn: true, reachable: true, password: "old-password" };
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
    if (path === "/api/settings") return answer(200, { shop_enabled: false });
    if (!api.reachable) throw new TypeError("Failed to fetch");
    if (!api.signedIn) return answer(401, { error: "Invalid or expired token" });
    if (path === "/api/schools/me") return answer(200, { school: SCHOOL });
    if (path === "/api/schools/students") return answer(200, { students: [] });
    if (path === "/api/schools/change-password") {
      const { currentPassword, newPassword } = JSON.parse(String(init.body));
      if (currentPassword !== api.password) return answer(401, { error: "Current password is incorrect" });
      Object.assign(api, { password: newPassword, signedIn: false });
      return answer(200, { success: true });
    }
    return answer(404, { error: "Not found" });
  }));
  sessionStorage.setItem("schoolSession", JSON.stringify({ token: "t", school: SCHOOL }));
  window.history.pushState(null, "", "/school/portal");
  render(<App />);
  await screen.findByText(/No students yet/);
  fireEvent.click(screen.getByRole("button", { name: "Change password" }));
  return api;
};
const field = (name: string) => document.querySelector<HTMLInputElement>(`input[name=${name}]`)!;
const change = (current: string) => {
  fireEvent.change(field("currentPassword"), { target: { value: current } });
  fireEvent.change(field("newPassword"), { target: { value: "new-password" } });
  fireEvent.change(field("confirm"), { target: { value: "new-password" } });
  fireEvent.submit(field("confirm").closest("form")!);
};

afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

describe("changing the password of a school", () => {
  it("stays on the form after a wrong current password, and works with the right one", async () => {
    const api = await openPortal();
    change("wrong-password");
    expect(await screen.findByText("Current password is incorrect")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/school/portal");
    expect(field("newPassword").value).toBe("new-password");

    await waitFor(() => expect(field("confirm").closest("form")!.querySelector("button")).toBeEnabled());
    change("old-password");
    await waitFor(() => expect(window.location.pathname).toBe("/school/login"));
    expect(api.password).toBe("new-password");
  });

  it("goes to the sign-in page when the sign-in has ended", async () => {
    const api = await openPortal();
    api.signedIn = false;
    change("old-password");
    await waitFor(() => expect(window.location.pathname).toBe("/school/login"));
    expect(sessionStorage.getItem("schoolSession")).toBeNull();
  });
});
