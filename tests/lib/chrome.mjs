// Headless Google Chrome, driven over the DevTools protocol with Node's own WebSocket.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export async function launchChrome() {
  const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0",
                                "--user-data-dir=" + mkdtempSync(join(tmpdir(), "chrome-")), "about:blank"]);
  const wsUrl = await new Promise((resolve, reject) => {
    let err = "";
    chrome.stderr.on("data", d => { err += d; const m = err.match(/ws:\/\/\S+/); if (m) resolve(m[0]); });
    chrome.on("exit", () => reject(new Error("Chrome exited: " + err)));
  });
  const ws = new WebSocket(wsUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0;
  const pending = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); pending.get(d.id)?.(d); pending.delete(d.id); };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    pending.set(++id, d => d.error ? reject(new Error(`${method}: ${d.error.message}`)) : resolve(d.result));
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

  return {
    send,
    // A new tab on url, with focus emulated so the page may use the clipboard.
    async open(url) {
      // blank first, then navigate: a tab opened on the url can swap processes while loading,
      // which ends the session attached to it
      const { targetId } = await send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
      await send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId);
      await send("Page.navigate", { url }, sessionId);
      const tab = {
        // The value of a JavaScript expression in the page, awaited; a thrown error throws here.
        async evaluate(expression) {
          const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
          if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
          return r.result.value;
        },
        async until(expression, ms = 10000) {
          for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 50))) {
            if (await tab.evaluate(expression)) return;
          }
          throw new Error("timed out waiting for " + expression);
        },
      };
      await tab.until(`location.href === ${JSON.stringify(url)} && document.readyState === "complete"`);
      return tab;
    },
    allowClipboard: origin => send("Browser.grantPermissions", { origin, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] }),
    close() { ws.close(); chrome.kill(); },
  };
}
