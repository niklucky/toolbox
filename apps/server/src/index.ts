import { resolve } from "node:path";
import homepage from "@toolbox/web/index.html";
import { createApi } from "./api";
import { openStore } from "./store";

const dataDirectory = resolve(process.env.TOOLBOX_DATA_DIR || ".toolbox");
// Bun resolves the production HTML manifest's assets from the working directory.
if (import.meta.file === "index.js") process.chdir(import.meta.dir);

const store = openStore(dataDirectory);
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.TOOLBOX_PORT ?? 3000),
  idleTimeout: 90,
  maxRequestBodySize: 32 * 1024,
  development: process.argv.includes("--dev") && { hmr: true, console: false },
  routes: { "/": homepage, "/api/*": createApi(store) },
  fetch: () => new Response("Not found", { status: 404 }),
});

console.log(`Toolbox is running at ${server.url}`);
