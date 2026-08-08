import { readFileSync, writeFileSync } from "node:fs";
const dir = new URL("./", import.meta.url).pathname;
const css = readFileSync(dir + "style.css", "utf8");
const js = ["app1.js", "app2.js", "app3.js"].map((f) => readFileSync(dir + f, "utf8")).join("\n");
if (js.includes("]]>")) throw new Error("JS contains CDATA terminator");
const video = "data:video/mp4;base64," + readFileSync("/tmp/ec/bg.mp4").toString("base64");
const webm = "data:video/webm;base64," + readFileSync("/tmp/ec/bg.webm").toString("base64");
const out = readFileSync(dir + "shell.svg", "utf8")
  .replace("/*{{CSS}}*/", () => "<![CDATA[\n" + css + "\n]]" + ">")
  .replace("/*{{JS}}*/", () => "<![CDATA[\n" + js + "\n]]" + ">")
  .replace("{{WEBM}}", () => webm)
  .replace("{{VIDEO}}", () => video);
writeFileSync(dir + "../../public/eclipsed.svg", out);
console.log("eclipsed.svg", (out.length / 1024).toFixed(0) + "kb");
