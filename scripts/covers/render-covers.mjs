// Draws the built-in collection covers (covers.html) into assets/covers. Needs only a browser.
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "../../assets/covers");
const server = createServer((req, res) => {
  const name = /^\/save\/([a-z]+(?:-s)?\.jpg)$/.exec(req.url ?? "")?.[1];
  if (req.method === "POST" && name) {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      writeFileSync(join(out, name), Buffer.concat(chunks));
      res.end();
    });
    return;
  }
  if (req.url === "/done") {
    res.end();
    server.close();
    server.closeAllConnections();
    return;
  }
  res.setHeader("content-type", "text/html");
  res.end(readFileSync(join(here, "covers.html")));
});
server.listen(8798, "127.0.0.1", () => console.log("Open http://localhost:8798"));
