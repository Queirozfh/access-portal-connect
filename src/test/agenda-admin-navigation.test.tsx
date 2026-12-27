import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/assets/agenda/agenda.js", () => ({
  mountAgenda(root: HTMLElement, onAdminChange: (open: boolean) => void) {
    const button = root.querySelector<HTMLButtonElement>("#agenda-admin")!;
    root.querySelector<HTMLElement>("#agenda-profile")!.hidden = false;
    button.hidden = false;
    button.onclick = () => onAdminChange(true);
    return () => { button.onclick = null; };
  },
}));

import { Route } from "@/routes/agenda-juridica_.index[.]html";

afterEach(() => vi.unstubAllGlobals());

it("opens and closes the agenda admin panel without changing the URL or remounting the agenda", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ configured: true, users: [], page: 1, nextPage: null })));
  const Page = Route.options.component!;
  render(<Page />);

  const url = window.location.href;
  const admin = screen.getByRole("button", { name: "Admin" });
  const workspace = admin.closest(".agenda-workspace") as HTMLElement;
  fireEvent.click(admin);

  expect(workspace.hidden).toBe(true);
  expect(await screen.findByRole("heading", { name: "Admin protegido" })).toBeTruthy();
  expect(window.location.href).toBe(url);

  fireEvent.click(screen.getByRole("button", { name: "Voltar à Agenda" }));
  expect(screen.queryByRole("heading", { name: "Admin protegido" })).toBeNull();
  expect(workspace.hidden).toBe(false);
  expect(screen.getByRole("button", { name: "Admin" })).toBe(admin);
  expect(window.location.href).toBe(url);
});
