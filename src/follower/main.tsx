// The whole app in a browser of the person's: a follower of dummyPlane's window (docs/design/web-whole-app.md).
// First: over plain HTTP, the Wi-Fi's, the page has no ids of its own.
import "@/lib/randomUuid";
import "@/app/assetPath";
import React from "react";
import ReactDOM from "react-dom/client";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { HINT_DELAY_MS, TooltipProvider } from "@/components/ui/tooltip";
import { Crash } from "./Crash";
import { bootFollower } from "./boot";
import { Shell } from "./Shell";
import "@/index.css";
import "./follower.css";

document.documentElement.lang = "en";
bootFollower();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary scope="app" fallback={(error, retry) => <Crash error={error} retry={retry} />}>
      <TooltipProvider delayDuration={HINT_DELAY_MS}>
        <Shell />
      </TooltipProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
