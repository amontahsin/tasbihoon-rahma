// Builds www/index.html (the installed app) from prototype.html (the clickable prototype source).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const src = readFileSync(new URL("../prototype.html", import.meta.url), "utf8");
const cut = src.lastIndexOf("</style>") + "</style>".length;
const head = src.slice(0, cut), body = src.slice(cut);
const html = `<!doctype html>
<html lang="en" class="appmode">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0D3B34">
<title>Tasbihoon Rahma</title>
<script>window.TR_APP = true; window.TR_OFFLINE = true; window.TR_PRIVACY_URL = "https://amontahsin.github.io/tasbihoon-rahma/privacy.html";</script>
${head}
</head>
<body>
${body}
</body>
</html>
`;
mkdirSync(new URL("../www/", import.meta.url), { recursive: true });
writeFileSync(new URL("../www/index.html", import.meta.url), html);
console.log("www/index.html written,", html.length, "bytes");
