import { ChangeSettings } from "../../panels/config/ChangeSettings";
import { ConfigServers } from "../../panels/config/ConfigServers";
import { PresetsPage } from "../../panels/config/PresetsPage";
import { ServerConfiguration } from "../../panels/config/ServerConfiguration";
import { TrafficPage } from "../../panels/config/TrafficPage";
import { useListMemory } from "../../listMemory";
import { PageActions, usePageHeading } from "../../ui/page";
import { RouteButton, useNavigation, useServers } from "../navigation";
import { pageForRoute } from "../routes";
import "../../ui/pages/config.css";

export default function ConfigPages() {
  const { route } = useNavigation();
  switch (pageForRoute(route).id) {
    case "config.server":
      return <OneServer clientId={route.item!} key={route.item} />;
    case "config.change":
      return <ChangeSettings />;
    case "config.presets":
      return <PresetsPage />;
    case "config.traffic":
      return <TrafficPage />;
    default:
      return <ConfigServers />;
  }
}

function OneServer({ clientId }: { clientId: string }) {
  const { href } = useNavigation();
  const { name } = useServers();
  // The way back leads to the same part of the list.
  const [tab] = useListMemory<string | null>("config:view", null);
  usePageHeading({
    parent: {
      href: href("Config", "overview", { tab }),
      label: "Configuration",
    },
    title: name(clientId),
  });
  return (
    <>
      <PageActions>
        <RouteButton item={clientId} subpage="rules" view="Config">
          Traffic & billing
        </RouteButton>
        <RouteButton item={clientId} subpage="instance_detail" view="Fleet">
          Open server
        </RouteButton>
      </PageActions>
      <ServerConfiguration clientId={clientId} />
    </>
  );
}
