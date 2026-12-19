import {http, HttpResponse} from "msw";
import {setupWorker} from "msw/browser";
import {handlers} from "./handlers";
import {applyPersonaFromURL} from "./personas";

const notMocked = [
  http.all("/bff/*", ({request}) => answerNotMocked(request)),
  http.all("/api/*", ({request}) => answerNotMocked(request)),
];

function answerNotMocked(request: Request) {
  console.error(`mock mode has no handler for ${request.method} ${new URL(request.url).pathname}`);
  return HttpResponse.json(
    {type: "about:blank", title: "Not mocked", status: 501, code: "KUMI-0014"},
    {status: 501, headers: {"Content-Type": "application/problem+json"}},
  );
}

export async function startMocks() {
  applyPersonaFromURL();
  await setupWorker(...handlers, ...notMocked).start({
    serviceWorker: {url: "/mockServiceWorker.js"},
    quiet: true,
    onUnhandledFrame: "bypass",
  });
}
