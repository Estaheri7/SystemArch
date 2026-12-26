import "./styles/theme.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.js";
import { ProjectWorkspace } from "./features/projects/ProjectWorkspace.js";
import { startTheme } from "./lib/theme.js";

startTheme();

const root = document.getElementById("root");
if (!root) throw new Error("Missing SystemArch root element.");

const projectId = /^\/projects\/([^/]+)\/?$/.exec(window.location.pathname)?.[1];

createRoot(root).render(
  <StrictMode>
    {projectId ? <ProjectWorkspace id={projectId} /> : <App />}
  </StrictMode>,
);
