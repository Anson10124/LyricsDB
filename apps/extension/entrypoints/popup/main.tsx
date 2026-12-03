import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Popup } from "./popup";
import "./style.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
