import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import { LanguageProvider } from "./i18n";
import { installControlPressGuard } from "./utils/controlPress";

installControlPressGuard();

const App = lazy(() => import("./App"));
const ArchiveViewerWindow = lazy(() =>
  import("./components/ArchiveViewerWindow").then((m) => ({
    default: m.ArchiveViewerWindow,
  })),
);

const isViewerWindow =
  new URLSearchParams(window.location.search).get("window") === "viewer";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <LanguageProvider>
      <Suspense fallback={null}>
        {isViewerWindow ? <ArchiveViewerWindow /> : <App />}
      </Suspense>
    </LanguageProvider>
  </React.StrictMode>,
);
