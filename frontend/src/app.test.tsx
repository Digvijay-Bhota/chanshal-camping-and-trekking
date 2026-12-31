import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthContext, type AuthContextType } from "./context/AuthContext";
import App from "./app";

vi.mock("react-hot-toast", () => ({
  default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
}));

const guest: AuthContextType = {
  user: null,
  isAuthenticated: false,
  loading: false,
  refreshUser: async () => {},
};

function renderAt(path: string) {
  return render(
    <AuthContext.Provider value={guest}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

afterEach(cleanup);

describe("lazy-loaded pages", () => {
  it("loads the terms page on demand", async () => {
    renderAt("/terms");
    expect(
      await screen.findByRole(
        "heading",
        { name: /terms/i, level: 1 },
        { timeout: 5000 },
      ),
    ).toBeTruthy();
  });

  it("loads a trek page on demand", async () => {
    renderAt("/treks/chanshal-pass");
    expect(
      await screen.findByRole(
        "heading",
        { name: "Chanshal Pass", level: 1 },
        { timeout: 5000 },
      ),
    ).toBeTruthy();
  });

  it("still shows the 404 text for an unknown address", async () => {
    renderAt("/no-such-page");
    expect(await screen.findByText(/404/)).toBeTruthy();
  });
});
