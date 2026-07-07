import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "public");
const DART_URL = "https://dart.fss.or.kr/dsac001/mainAll.do";
const DART_ORIGIN = "https://dart.fss.or.kr";
const PORT = Number(process.env.PORT || 4173);

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

function decodeEntities(value) {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#40;/g, "(")
    .replace(/&#41;/g, ")");
}

function textFromHtml(html) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function firstAnchorText(html) {
  const match = html.match(/<a\b[^>]*>([\s\S]*?)<\/a>/i);
  return match ? textFromHtml(match[1]) : textFromHtml(html);
}

function firstSpanTitle(html) {
  const match = html.match(/<span\b[^>]*title=["']([^"']+)["'][^>]*>/i);
  return match ? decodeEntities(match[1]).trim() : "";
}

function extractCells(rowHtml) {
  const cells = [];
  const cellRegex = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;
  let match;

  while ((match = cellRegex.exec(rowHtml))) {
    cells.push(match[1]);
  }

  return cells;
}

function parseDisclosures(html) {
  const bodyMatch = html.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i);
  if (!bodyMatch) return [];

  const rows = [];
  const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;

  while ((rowMatch = rowRegex.exec(bodyMatch[1]))) {
    const rowHtml = rowMatch[1];
    const cells = extractCells(rowHtml);
    if (cells.length < 5) continue;

    const reportCell = cells[2] || "";
    const linkMatch = reportCell.match(/href=["']([^"']+)["']/i);
    const rcpMatch = reportCell.match(/rcpNo=(\d+)/i) || reportCell.match(/openReportViewer\(['"](\d+)['"]/i);
    const href = linkMatch ? linkMatch[1] : "";
    const reportUrl = rcpMatch
      ? `${DART_ORIGIN}/dsaf001/main.do?rcpNo=${rcpMatch[1]}`
      : href.startsWith("http")
        ? href
        : `${DART_ORIGIN}${href}`;

    const disclosure = {
      time: textFromHtml(cells[0]),
      market: firstSpanTitle(cells[1]),
      company: firstAnchorText(cells[1]),
      reportName: textFromHtml(reportCell),
      submitter: textFromHtml(cells[3]),
      receivedDate: textFromHtml(cells[4]),
      remarks: textFromHtml(cells[5] || ""),
      rcpNo: rcpMatch?.[1] || "",
      url: reportUrl
    };

    if (disclosure.reportName && disclosure.company) {
      rows.push(disclosure);
    }
  }

  return rows;
}

function getKeywords(searchParams) {
  return (searchParams.get("keywords") || "")
    .split(/[,\n]/)
    .map((keyword) => keyword.trim())
    .filter(Boolean);
}

function annotateMatches(disclosures, keywords) {
  if (keywords.length === 0) {
    return disclosures.map((item) => ({ ...item, matched: false, matchedKeywords: [] }));
  }

  const normalizedKeywords = keywords.map((keyword) => keyword.toLocaleLowerCase("ko-KR"));

  return disclosures
    .map((item) => {
      const haystack = [
        item.company,
        item.reportName,
        item.submitter,
        item.receivedDate,
        item.remarks,
        item.rcpNo
      ].join(" ").toLocaleLowerCase("ko-KR");
      const matchedKeywords = keywords.filter((_, index) => haystack.includes(normalizedKeywords[index]));

      return {
        ...item,
        matched: matchedKeywords.length > 0,
        matchedKeywords
      };
    })
    .sort((a, b) => Number(b.matched) - Number(a.matched));
}

async function fetchDartDisclosures(keywords) {
  const response = await fetch(DART_URL, {
    headers: {
      "User-Agent": "Mozilla/5.0 Dart Today Disclosure Watch/1.0",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.7,en;q=0.6"
    }
  });

  if (!response.ok) {
    throw new Error(`DART 응답 오류: ${response.status} ${response.statusText}`);
  }

  const html = await response.text();
  const disclosures = parseDisclosures(html);
  const results = annotateMatches(disclosures, keywords);

  return {
    source: DART_URL,
    fetchedAt: new Date().toISOString(),
    total: results.length,
    matched: results.filter((item) => item.matched).length,
    keywords,
    items: results
  };
}

async function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": contentTypes[".json"], "Cache-Control": "no-store" });
  res.end(JSON.stringify(payload));
}

async function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const requestedPath = url.pathname === "/" ? "/index.html" : url.pathname;
  const safePath = path.normalize(requestedPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(publicDir, safePath);

  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const file = await readFile(filePath);
    const ext = path.extname(filePath);
    res.writeHead(200, {
      "Content-Type": contentTypes[ext] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    res.end(file);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname === "/api/disclosures") {
      const keywords = getKeywords(url.searchParams);
      const payload = await fetchDartDisclosures(keywords);
      await sendJson(res, 200, payload);
      return;
    }

    await serveStatic(req, res);
  } catch (error) {
    await sendJson(res, 500, {
      error: error instanceof Error ? error.message : "알 수 없는 오류가 발생했습니다."
    });
  }
});

server.listen(PORT, () => {
  console.log(`DART disclosure watcher: http://localhost:${PORT}`);
});
