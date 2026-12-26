// The corner widget's page (widget.html): a window of its own, shown while dummyPlane is minimized
// (src-tauri/src/widget.rs). It loads none of the canvas, the terminals or the stores: its snapshot says it all.
import "@/host/choose";
import React from "react";
import ReactDOM from "react-dom/client";
import { WidgetApp } from "./WidgetApp";
import "@/index.css";

document.documentElement.lang = "en";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <WidgetApp />
  </React.StrictMode>,
);
