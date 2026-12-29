// First: Excalidraw reads its asset path when it loads.
import "./app/assetPath";
// Then what runs the page: what follows asks it.
import "./host/choose";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AppCrash } from "./shell/CrashNotice";
import { installLogging } from "./app/log";
import { startTheme } from "./app/theme";
import { keepFramesWhileHidden } from "./app/hiddenFrames";
import { installPageZoomGuard } from "./app/pageZoom";
import { installNativeMenuRule } from "./lib/nativeMenu";
import { installFileDrop } from "./canvas/fileDrop";
import { trackTerminalFocus } from "./canvas/keyboardFocus";
import { installShortcuts } from "./commands/dispatch";
import { installRadial } from "./radial/install";
import { installThreadLinks } from "./links/openRoute";
import { installChatWork } from "./nodes/terminal/chatWork";
import { installMinimizing } from "./nodes/terminal/minimize";
import "./index.css";

// First: what follows can already write to the log file.
installLogging();
document.documentElement.lang = "en";
startTheme();
// For the app's whole life.
keepFramesWhileHidden();
installPageZoomGuard(window);
installNativeMenuRule(window);
installShortcuts(window);
trackTerminalFocus(document);
installRadial(window);
installMinimizing();
installFileDrop(window);
installThreadLinks();
installChatWork();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary scope="app" fallback={(error) => <AppCrash error={error} />}>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
