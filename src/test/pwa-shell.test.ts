import { existsSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const folder = "public/meu-patrimonio/";
const shell = readFileSync(folder + "index.html", "utf8");
const source = readFileSync(folder + "sw.js", "utf8");
const base = "https://hub.example.test/meu-patrimonio/";
type WorkerEvent = {
  request?: { url: string; method: string; mode: string };
  waitUntil?: (promise: Promise<unknown>) => void;
  respondWith?: (promise: Promise<unknown>) => void;
};

const listeners = new Map<string, (event: WorkerEvent) => void>();
const cache = {
  addAll: vi.fn(), open: vi.fn(), keys: vi.fn(),
  delete: vi.fn(), match: vi.fn(),
};
const network = vi.fn();
const shellUrl = base + "index.html";

beforeEach(() => {
  vi.resetAllMocks();
  listeners.clear();
  cache.open.mockResolvedValue(cache);
  cache.addAll.mockResolvedValue(undefined);
  new Function("self", "caches", "fetch", source)({
    location: new URL(base + "sw.js"),
    addEventListener: (name: string, listener: (event: WorkerEvent) => void) => listeners.set(name, listener),
    skipWaiting: vi.fn(), clients: { claim: vi.fn() },
  }, cache, network);
});

describe("PWA do Meu Patrimônio", () => {
  it("inclui no cache offline todos os scripts e estilos locais referenciados na tela", async () => {
    const waitUntil = vi.fn();
    listeners.get("install")!({ waitUntil });
    await waitUntil.mock.calls[0]![0];
    const cached = cache.addAll.mock.calls[0]![0] as string[];
    const page = new DOMParser().parseFromString(shell, "text/html");
    for (const node of page.querySelectorAll("script[src], link[rel=stylesheet][href]")) {
      const url = new URL(node.getAttribute("src") ?? node.getAttribute("href")!, base);
      if (url.origin !== new URL(base).origin) continue;
      expect(existsSync(folder + url.pathname.split("/").at(-1)), url.href).toBe(true);
      expect(cached, url.href).toContain(url.href);
    }
  });

  it("usa o shell local se uma navegação ficar sem rede", async () => {
    network.mockRejectedValue(new TypeError("offline"));
    cache.match.mockResolvedValue("shell offline");
    const respondWith = vi.fn();
    listeners.get("fetch")!({ request: { url: shellUrl, method: "GET", mode: "navigate" }, respondWith });
    expect(await respondWith.mock.calls[0]![0]).toBe("shell offline");
    expect(cache.match).toHaveBeenCalledWith(shellUrl);
  });

  it("deixa operações de API e arquivos externos fora do cache de recursos", () => {
    const respondWith = vi.fn();
    for (const request of [
      { url: "https://hub.example.test/api/public/financial-state", method: "GET", mode: "cors" },
      { url: "https://hub.example.test/api/public/financial-state", method: "POST", mode: "cors" },
      { url: "https://fonts.example.test/example", method: "GET", mode: "cors" },
    ]) listeners.get("fetch")!({ request, respondWith });
    expect(respondWith).not.toHaveBeenCalled();
    expect(cache.match).not.toHaveBeenCalled();
  });

  it("remove apenas caches antigos do aplicativo", async () => {
    const current = cache.open.mock.calls[0]?.[0] ?? source.match(/const CACHE_NAME='([^']+)'/)![1];
    cache.keys.mockResolvedValue([current, "meu-patrimonio-shell-v1", "another-app"]);
    const waitUntil = vi.fn();
    listeners.get("activate")!({ waitUntil });
    await waitUntil.mock.calls[0]![0];
    expect(cache.delete.mock.calls).toEqual([["meu-patrimonio-shell-v1"]]);
  });
});
