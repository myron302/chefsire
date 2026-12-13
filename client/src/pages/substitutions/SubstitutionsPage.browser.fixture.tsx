import React from "react";
import { createRoot } from "react-dom/client";
import "../../index.css";
import SubstitutionsPage from "./SubstitutionsPage";

createRoot(document.getElementById("fixture")!).render(React.createElement(SubstitutionsPage));
