import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LiveApp } from "@/view/live-app";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root");
createRoot(root).render(
  <StrictMode>
    <LiveApp />
  </StrictMode>,
);
