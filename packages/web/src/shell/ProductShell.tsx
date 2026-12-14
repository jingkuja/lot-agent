import { useCallback, useEffect, useState } from "react";
import { Workspace } from "../pages/Workspace.js";
import { useModels } from "../hooks/useModels.js";

const REMOVED_PREFIXES = ["/digital-employee", "/comic-drama", "/marketing-video", "/digital-presenter"];

function currentPath(): string {
  return window.location.pathname || "/assistant";
}

/**
 * Keeps the assistant mounted cleanly and redirects legacy removed-module URLs
 * (`/digital-employee`, `/comic-drama`) back to `/assistant`.
 */
export function ProductShell() {
  const [pathname, setPathname] = useState(currentPath);
  const { models: modelCatalog, reload: reloadModels } = useModels();

  useEffect(() => {
    const onPopState = () => setPathname(currentPath());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const replacePath = useCallback((path: string) => {
    if (window.location.pathname !== path) window.history.replaceState({}, "", path);
    setPathname(path);
  }, []);

  useEffect(() => {
    if (REMOVED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
      replacePath("/assistant");
    }
  }, [pathname, replacePath]);

  return (
    <div className="product-shell-view">
      <Workspace modelCatalog={modelCatalog} onReloadModels={() => void reloadModels()} />
    </div>
  );
}
