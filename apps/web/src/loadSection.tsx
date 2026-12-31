import { useEffect, useState, type ComponentType } from "react";

// Render on resolution, without a fallback delay on the initial table.
export function loadSection<P extends object>(
  load: () => Promise<ComponentType<P>>,
) {
  let Section: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  return function SectionLoader(props: P) {
    const [ready, setReady] = useState(Boolean(Section));
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (ready) return;
      let active = true;
      pending ??= load();
      pending.then(
        (component) => {
          Section = component;
          if (active) setReady(true);
        },
        () => {
          pending = undefined;
          if (active) setFailed(true);
        },
      );
      return () => {
        active = false;
      };
    }, [ready]);
    if (ready && Section) return <Section {...props} />;
    // A tab can outlive a deployment. Never refresh over an unsaved draft automatically.
    if (failed)
      return (
        <section className="alert" role="alert">
          <p>
            This section could not load. Check your connection or reload Studio.
            Reloading discards unsaved changes.
          </p>
          <button className="quiet" onClick={() => window.location.reload()}>
            Reload Studio
          </button>
        </section>
      );
    return <p role="status">Loading section…</p>;
  };
}
