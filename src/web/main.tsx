import "@fontsource/grenze/700.css";
import "@fontsource/alegreya-sans/400.css";
import "@fontsource/alegreya-sans/700.css";
import "./style.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";

const root = document.getElementById("root");
if (!root) throw new Error("Chybí kořenový prvek stránky.");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
