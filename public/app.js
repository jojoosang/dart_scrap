const form = document.querySelector("#searchForm");
const keywordsInput = document.querySelector("#keywords");
const resultsEl = document.querySelector("#results");
const noticeEl = document.querySelector("#notice");
const totalCountEl = document.querySelector("#totalCount");
const matchCountEl = document.querySelector("#matchCount");
const fetchedAtEl = document.querySelector("#fetchedAt");
const submitButton = form.querySelector("button");

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function keywordList(value) {
  return value
    .split(/[,\n]/)
    .map((keyword) => keyword.trim())
    .filter(Boolean);
}

function highlight(value, keywords) {
  let html = escapeHtml(value || "");
  for (const keyword of keywords) {
    const escapedKeyword = escapeHtml(keyword);
    const pattern = new RegExp(escapedKeyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    html = html.replace(pattern, (match) => `<mark>${match}</mark>`);
  }
  return html;
}

function formatFetchedAt(isoString) {
  if (!isoString) return "-";
  return new Intl.DateTimeFormat("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  }).format(new Date(isoString));
}

function setLoading(isLoading) {
  submitButton.disabled = isLoading;
  submitButton.textContent = isLoading ? "조회중" : "조회";
}

function setNotice(message, isError = false) {
  noticeEl.textContent = message;
  noticeEl.classList.toggle("error", isError);
}

function renderItems(items, keywords) {
  if (items.length === 0) {
    resultsEl.innerHTML = "";
    setNotice("표시할 공시가 없습니다.");
    return;
  }

  resultsEl.innerHTML = items
    .map((item) => {
      const chips = item.matchedKeywords?.length
        ? item.matchedKeywords.map((keyword) => `<span class="chip">${escapeHtml(keyword)}</span>`).join("")
        : "";

      return `
        <article class="disclosure ${item.matched ? "match" : ""}">
          <div class="time">${escapeHtml(item.time || "-")}</div>
          <div class="main-info">
            <p class="company">${highlight(item.company, keywords)}</p>
            <a class="report" href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">
              ${highlight(item.reportName, keywords)}
            </a>
            <div class="meta">
              <span>제출인: ${highlight(item.submitter || "-", keywords)}</span>
              <span>접수일자: ${escapeHtml(item.receivedDate || "-")}</span>
              ${item.rcpNo ? `<span>접수번호: ${escapeHtml(item.rcpNo)}</span>` : ""}
              ${item.remarks ? `<span>비고: ${highlight(item.remarks, keywords)}</span>` : ""}
            </div>
          </div>
          <div class="chips">${chips}</div>
        </article>
      `;
    })
    .join("");
}

async function fetchDisclosures(keywords) {
  const params = new URLSearchParams();
  if (keywords.length > 0) params.set("keywords", keywords.join(","));

  const response = await fetch(`/api/disclosures?${params.toString()}`, {
    cache: "no-store"
  });
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.error || "공시 정보를 가져오지 못했습니다.");
  }

  return payload;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const keywords = keywordList(keywordsInput.value);

  setLoading(true);
  setNotice("DART에서 최신 공시 목록을 가져오는 중입니다.");
  resultsEl.innerHTML = "";

  try {
    const payload = await fetchDisclosures(keywords);

    totalCountEl.textContent = payload.total.toLocaleString("ko-KR");
    matchCountEl.textContent = payload.matched.toLocaleString("ko-KR");
    fetchedAtEl.textContent = formatFetchedAt(payload.fetchedAt);

    if (keywords.length === 0) {
      setNotice("키워드 없이 조회해서 오늘의 전체 공시를 표시합니다.");
    } else if (payload.matched === 0) {
      setNotice("입력한 키워드와 일치하는 공시는 아직 없지만, 오늘의 전체 공시는 아래에 표시됩니다.");
    } else {
      setNotice(`키워드와 일치하는 공시 ${payload.matched.toLocaleString("ko-KR")}건을 위쪽에 강조했습니다.`);
    }

    renderItems(payload.items, keywords);
  } catch (error) {
    totalCountEl.textContent = "-";
    matchCountEl.textContent = "-";
    fetchedAtEl.textContent = "-";
    setNotice(error instanceof Error ? error.message : "알 수 없는 오류가 발생했습니다.", true);
  } finally {
    setLoading(false);
  }
});
