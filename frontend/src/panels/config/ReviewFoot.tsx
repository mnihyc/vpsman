import { createContext, useContext } from "react";
import { createPortal } from "react-dom";
import { serverCount } from "../../runTargets";
import { Button } from "../../ui/controls";

const Foot = createContext<HTMLElement | null>(null);

/**
 * The bar of a page or the foot of a sheet. The form above fills it, so its
 * button keeps one place and stays in sight however long the form is.
 */
export const FootProvider = Foot.Provider;

/** The one button of a change. It names what is missing instead of being off. */
export function ReviewFoot({
  busy,
  onReview,
  problem,
  servers,
}: {
  busy: boolean;
  onReview: () => void;
  problem: string | null;
  /** How many servers the choice matches; 0 while that is not known. */
  servers: number;
}) {
  const foot = useContext(Foot);
  return (
    foot &&
    createPortal(
      <>
        {problem && (
          <span className="fieldError" role="alert">
            {problem}
          </span>
        )}
        <Button busy={busy} onClick={onReview} variant="primary">
          {servers > 0
            ? `Review change for ${serverCount(servers)}`
            : "Review change"}
        </Button>
      </>,
      foot,
    )
  );
}
