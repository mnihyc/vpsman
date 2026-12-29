import { useEffect, useRef, type ComponentProps } from "react";
import { Notice } from "../../ui/display";

/**
 * The answer to saving a form, at its end. The form can be longer than the
 * screen, so the answer comes into view by itself.
 */
export function FormNotice(props: ComponentProps<typeof Notice>) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => place.current?.scrollIntoView({ block: "center" }), []);
  return (
    <div ref={place}>
      <Notice {...props} />
    </div>
  );
}
