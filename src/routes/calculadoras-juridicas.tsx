import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/calculadoras-juridicas")({
  beforeLoad: () => { throw redirect({ to: "/calculadoras-juridicas/index.html", replace: true }); },
});
