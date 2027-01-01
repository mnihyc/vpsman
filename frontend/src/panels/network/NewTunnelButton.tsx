import { Plus } from "lucide-react";
import { useNavigation } from "../../console/navigation";
import { Button } from "../../ui/controls";
import { useNetworkAccess } from "./useNetworkAccess";

/** Opens the form for a new tunnel, from the title bar or an empty page. */
export function NewTunnelButton({ inHeader = false }: { inHeader?: boolean }) {
  const { go } = useNavigation();
  const { writeReason } = useNetworkAccess();
  return (
    <Button
      disabledReason={writeReason}
      icon={Plus}
      iconOnPhone={inHeader}
      onClick={() => go("Network", "tunnel_plans", { tab: "new" })}
      variant="primary"
    >
      New tunnel
    </Button>
  );
}
