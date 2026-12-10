import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/labor-calculator")({
  server: {
    handlers: {
      GET: () => Response.json({
        error: "A Calculadora Trabalhista agora fica no sistema Calculadoras Jurídicas do Hub Centralizado.",
        url: "/calculadoras-juridicas/index.html",
      }, { status: 410 }),
    },
  },
});
