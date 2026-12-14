import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { HubLanding, type LandingSettings } from "@/features/hub/hub-landing";
import { hubDefaults } from "@/lib/hub-settings";

const getLanding = createServerFn({ method: "GET" }).handler(async (): Promise<LandingSettings> => {
  const { readHubSettings } = await import("@/lib/hub-operations.server");
  const { homeTitle, tagline, introduction, notice, supportUrl, descriptions } =
    await readHubSettings().catch(() => hubDefaults);
  return { homeTitle, tagline, introduction, notice, supportUrl, descriptions };
});

export const Route = createFileRoute("/")({
  loader: () => getLanding(),
  head: ({ loaderData }) => {
    const settings = loaderData ?? hubDefaults;
    return {
      meta: [
        { title: settings.homeTitle + " — Escolha um sistema" },
        { name: "description", content: settings.introduction },
        { property: "og:title", content: settings.homeTitle },
        { property: "og:description", content: settings.tagline },
      ],
      links: [{ rel: "stylesheet", href: "/hub.css" }],
    };
  },
  component: HubHome,
});

function HubHome() {
  return <HubLanding settings={Route.useLoaderData()} />;
}
