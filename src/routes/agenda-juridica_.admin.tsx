import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/agenda-juridica_/admin")({
  beforeLoad: () => { throw redirect({ href: "/agenda-juridica/index.html", replace: true }); },
});
