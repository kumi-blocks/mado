import {StrictMode} from "react";
import {createRoot} from "react-dom/client";
import {QueryClientProvider} from "@tanstack/react-query";
import {RouterProvider} from "@tanstack/react-router";
import {ThemeProvider} from "next-themes";
import "./i18n";
import "./index.css";
import {dropExpiredDrafts} from "./lib/draft";
import {createQueryClient} from "./queryClient";
import {buildRouter} from "./router";

const queryClient = createQueryClient();
const router = buildRouter(queryClient);

window.setInterval(dropExpiredDrafts, 60_000);

const root = document.getElementById("root");
if (!root) {
  throw new Error("index.html has no #root");
}

if (import.meta.env.MODE === "mock") {
  const {startMocks} = await import("./mocks/browser");
  await startMocks();
}

createRoot(root).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
