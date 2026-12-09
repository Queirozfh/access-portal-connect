import { createFileRoute } from "@tanstack/react-router";
import { verifyAndActivateInfinitePayOrder } from "@/lib/infinitepay.server";

const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "Content-Type": "application/json" },
  });

export const Route = createFileRoute("/api/public/infinitepay-webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const declaredLength = Number(request.headers.get("content-length") || 0);
        if (declaredLength > 16_384) return reply({ error: "Payload muito grande." }, 413);
        let payload: Record<string, unknown>;
        try {
          const raw = await request.text();
          if (raw.length > 16_384) return reply({ error: "Payload muito grande." }, 413);
          const parsed: unknown = JSON.parse(raw);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
            return reply({ error: "Payload inválido." }, 400);
          payload = parsed as Record<string, unknown>;
        } catch {
          return reply({ error: "Payload inválido." }, 400);
        }

        const orderNsu = typeof payload["order_nsu"] === "string" ? payload["order_nsu"] : "";
        const transactionNsu =
          typeof payload["transaction_nsu"] === "string" ? payload["transaction_nsu"] : "";
        const invoiceSlug =
          typeof payload["invoice_slug"] === "string"
            ? payload["invoice_slug"]
            : typeof payload["slug"] === "string"
              ? payload["slug"]
              : "";
        if (!/^[0-9a-f-]{36}$/i.test(orderNsu))
          return reply({ error: "Referência de pedido inválida." }, 400);
        // InfinitePay's webhook is unsigned: these values are not trusted until
        // payment_check confirms the exact order, transaction, invoice and amount.
        if (
          !transactionNsu ||
          transactionNsu.length > 200 ||
          !invoiceSlug ||
          invoiceSlug.length > 200
        )
          return reply({ ok: true, pending: true });

        try {
          const result = await verifyAndActivateInfinitePayOrder({
            orderNsu,
            transactionNsu,
            invoiceSlug,
          });
          return reply({ ok: true, paid: result.paid });
        } catch (error) {
          console.error("[infinitepay] Webhook verification did not complete", {
            message: error instanceof Error ? error.message : "unknown",
          });
          return reply({ error: "A confirmação será repetida." }, 503);
        }
      },
    },
  },
});
