/**
 * Lazy slots for the live UI. Rendered only when the page has a live layer (the
 * owner), so other users never fetch these chunks.
 */
import { lazy, Suspense, type ComponentProps } from "react";

const LiveRowImpl = lazy(() => import("./ui/LiveRow"));

export function LiveRowSlot(props: ComponentProps<typeof LiveRowImpl>) {
  return (
    <Suspense fallback={null}>
      <LiveRowImpl {...props} />
    </Suspense>
  );
}
