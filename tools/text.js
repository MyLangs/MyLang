// A document as the tools read it: with `\n` line endings, so a Windows checkout with CRLF
// finds the same examples as any other.
const fs = require("node:fs");

function readText(file) {
  return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
}

module.exports = { readText };
