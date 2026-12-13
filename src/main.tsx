import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import "./index.css";
import App from "./App.tsx";

// Marks Windows for styles that differ there (the tray player has its own in tray/TrayPlayer.css).
if (navigator.userAgent.includes("Windows")) document.documentElement.classList.add("is-windows");
// WebKitGTK (Linux) does not render `backdrop-filter`, so the glass panels would read as
// see-through tints over the page. Marks Linux for the opaque panel fallback in the stylesheets.
if (/Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent)) {
  document.documentElement.classList.add("is-linux");
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {/* Motion animations follow the system's Reduce motion setting (fades stay, movement goes). */}
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </StrictMode>,
);
