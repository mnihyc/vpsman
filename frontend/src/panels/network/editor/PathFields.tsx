import { otherSide, TUNNEL_SIDES } from "../../../tunnelEnds";
import { Button } from "../../../ui/controls";
import { asLabel } from "../networkText";
import { DraftInput, EditorFold } from "./EditorParts";
import { choosesSource, outerFamily } from "./tunnelProblems";
import type { TunnelEditorState } from "./useTunnelEditor";

/** Where the two servers reach each other outside the tunnel. */
export function PathFields({ editor }: { editor: TunnelEditorState }) {
  const { draft, form, moved, names } = editor;
  const remotes = TUNNEL_SIDES.map((side) => form[`${side}RemoteUnderlay`].trim());
  const suggested =
    draft.isNew &&
    !draft.owned.has("leftRemoteUnderlay") &&
    !draft.owned.has("rightRemoteUnderlay");
  const sourceNeeded = outerFamily(form) === "ipv6";
  return (
    <EditorFold
      editor={editor}
      section="path"
      summary={
        remotes.every(Boolean)
          ? `${names.left} at ${remotes[1]}, ${names.right} at ${remotes[0]}${suggested ? ", from their last connection" : ""}`
          : form.leftClientId && form.rightClientId
            ? "An address is missing"
            : "Choose both servers first"
      }
      title="How they reach each other"
    >
      <div className="netEditorPair">
        {TUNNEL_SIDES.map((side) => (
          <div className="netForm" key={side}>
            <DraftInput
              editor={editor}
              field={`${side}RemoteUnderlay`}
              label={asLabel(`${names[side]} finds ${names[otherSide(side)]} at`)}
              placeholder="IP address"
            />
            {moved
              .filter((server) => server.side === otherSide(side))
              .map((server) => (
                <p className="netMoved" key={server.side}>
                  {names[server.side]} connects from {server.to}.
                  <Button
                    aria-label={`Use it, ${server.to}`}
                    onClick={() => editor.takeAddress(server)}
                    size="sm"
                  >
                    Use it
                  </Button>
                </p>
              ))}
            {choosesSource(form) && (
              <DraftInput
                editor={editor}
                field={`${side}LocalUnderlay`}
                help={
                  sourceNeeded
                    ? undefined
                    : "Behind NAT this is the private address of the interface. Leave it empty to let the system choose."
                }
                label={`Address of ${names[side]} itself`}
                optional={!sourceNeeded}
                placeholder={sourceNeeded ? "IPv6 address" : "Chosen by the system"}
              />
            )}
          </div>
        ))}
      </div>
    </EditorFold>
  );
}
