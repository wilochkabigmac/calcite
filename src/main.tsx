import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";

// Suppress the benign ResizeObserver loop warning (fires in bursts inside
// React Flow when many nodes resize); it is noise, not an error state.
window.addEventListener("error", (e) => {
  if (e.message === "ResizeObserver loop completed with undelivered notifications.") {
    e.stopImmediatePropagation();
  }
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
