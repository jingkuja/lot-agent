import { useI18n } from "./i18n/index.js";
import { ProductShell } from "./shell/ProductShell.js";
import { ThemeToggle } from "./components/ThemeToggle.js";
import { Titlebar } from "./components/Titlebar.js";
import { DownloadToast } from "./components/DownloadToast.js";
import { DesktopDownload } from "./components/DesktopDownload.js";
import { DesktopUpdate } from "./components/DesktopUpdate.js";
import { PublicImageShare } from "./components/PublicImageShare.js";
import "./App.css";

export default function App() {
  if (/^\/share(?:\/|$)/.test(window.location.pathname)) {
    const token = /^\/share\/([^/]+)\/?$/.exec(window.location.pathname)?.[1] ?? "";
    return <><PublicImageShare token={token} /><ThemeToggle /></>;
  }
  return <StandaloneApp />;
}

function StandaloneApp() {
  const { enabled: international } = useI18n();
  const showDesktopDownload = !international && !window.lotDesktop;

  return (
    <div className={`app-shell${showDesktopDownload || window.lotDesktop?.getUpdateState ? " has-desktop-download" : ""}`}>
      <Titlebar />
      <ProductShell />
      {showDesktopDownload && <DesktopDownload />}
      <ThemeToggle />
      <DownloadToast />
      <DesktopUpdate />
    </div>
  );
}
