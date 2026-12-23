import { fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import agendaHtml from "@/assets/agenda/agenda.html?raw";
import { mountAgenda } from "@/assets/agenda/agenda.js";

const storage = vi.hoisted(() => ({
  open: vi.fn(),
  save: vi.fn(),
  close: vi.fn(),
}));

vi.mock("@/assets/agenda/agenda-storage.js", () => ({
  createAgendaStorage: () => ({ ...storage, maxFileMegabytes: 2 }),
}));

let root: HTMLElement;
let unmount: () => void;

beforeEach(() => {
  storage.open.mockResolvedValue({
    cases: [{ id: 1, titulo: "Caso de teste", num: "123", area: "civel", fase: "Em análise", prazo: null, partes: [], anexos: [{ name: "anexo.pdf" }], campos: [] }],
    fees: [{ pid: 1, cliente: "Cliente", tipo: "À vista", total: 100, parcelas: [{ rot: "À vista", valor: 100, venc: null, pago: false }] }],
    sequence: 1,
  });
  storage.save.mockResolvedValue(undefined);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(
    url.endsWith("agenda-access")
      ? { userId: "user-1", allowed: true, isAdmin: false }
      : { userId: "user-1", access_token: "token" },
  )));
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event("close")); } });
  root = document.createElement("div");
  root.innerHTML = agendaHtml;
  document.body.append(root);
  unmount = mountAgenda(root, () => {});
});

afterEach(() => {
  unmount();
  root.remove();
  delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).showModal;
  delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).close;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  storage.open.mockReset();
  storage.save.mockReset();
  storage.close.mockReset();
});

it("asks for confirmation and removes the case, its attachments and fees from the saved profile", async () => {
  await waitFor(() => expect(root.querySelector(".kcard")).not.toBeNull());
  fireEvent.click(root.querySelector('[data-case-action="open"]')!);
  fireEvent.click(root.querySelector('[data-act="delete"]')!);
  const dialog = root.querySelector<HTMLDialogElement>("#delete-case-dialog")!;
  expect(dialog.open).toBe(true);
  expect(dialog.textContent).toContain("honorários vinculados");

  fireEvent.click(root.querySelector("#cancel-delete-case")!);
  expect(dialog.open).toBe(false);
  expect(root.querySelector(".kcard")).not.toBeNull();
  expect(storage.save).not.toHaveBeenCalled();

  fireEvent.click(root.querySelector('[data-act="delete"]')!);
  fireEvent.click(root.querySelector("#confirm-delete-case")!);
  await waitFor(() => expect(storage.save).toHaveBeenCalledWith({ cases: [], fees: [], sequence: 1 }));
  await waitFor(() => expect(root.querySelector(".kcard")).toBeNull());
  expect(dialog.open).toBe(false);
});

it("keeps the case visible when saving the deletion fails", async () => {
  storage.save.mockRejectedValueOnce(new Error("Sem espaço para salvar."));
  await waitFor(() => expect(root.querySelector(".kcard")).not.toBeNull());
  fireEvent.click(root.querySelector('[data-case-action="open"]')!);
  fireEvent.click(root.querySelector('[data-act="delete"]')!);
  fireEvent.click(root.querySelector("#confirm-delete-case")!);
  await waitFor(() => expect(root.querySelector("#delete-case-error")?.textContent).toContain("Sem espaço"));
  expect(root.querySelector(".kcard")).not.toBeNull();
  expect(root.querySelector<HTMLDialogElement>("#delete-case-dialog")!.open).toBe(true);
});
