const DISCORD_USER_ID = "690729789702537336";
const LANYARD_URL = `https://api.lanyard.rest/v1/users/${DISCORD_USER_ID}`;
const VISITOR_URL = "https://komarev.com/ghpvc/?username=hnitch&style=for-the-badge&color=a7d1f0&label=curious+visitors";
// Verified from the existing counter, not a reset or invented starting count.
const VISITOR_SEED = { count: 1282, checkedAt: "2026-10-12" };

const svgHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0, s-maxage=0",
  "CDN-Cache-Control": "no-store",
  "Content-Type": "image/svg+xml; charset=utf-8",
  Expires: "0",
  "Surrogate-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

function decode(value = "") {
  return String(value)
    .replaceAll("&amp;", "&")
    .replaceAll("&#039;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");
}

function escapeXml(value = "") {
  return decode(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function escapeDisplay(value = "") {
  return escapeXml(decode(value).replace(/\s*,\s*/g, " , "));
}

function wrapLines(value, maxChars) {
  const words = String(value).trim().split(/\s+/).flatMap((word) => {
    if (word.length <= maxChars) return [word];
    return word.match(new RegExp(`.{1,${maxChars}}`, "g")) || [word];
  });
  const lines = [];
  let line = "";
  for (const word of words) {
    if (!line) line = word;
    else if (`${line} ${word}`.length <= maxChars) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function wrappedText({ x, y, width, height, value, size, weight = 600, color = "#fffaf5", lineHeight = 1.2 }) {
  let fittedSize = size;
  let lines = [];
  let step = fittedSize * lineHeight;
  let maxLines = Math.max(1, Math.floor(height / step));
  while (fittedSize >= 10) {
    step = fittedSize * lineHeight;
    maxLines = Math.max(1, Math.floor(height / step));
    const maxChars = Math.max(8, Math.floor(width / (fittedSize * .62)));
    lines = wrapLines(value, maxChars);
    if (lines.length <= maxLines) break;
    if (fittedSize === 10) {
      lines = lines.slice(0, maxLines);
      break;
    }
    fittedSize -= 1;
  }
  const tspans = lines.map((line, index) => `<tspan x="${x}" y="${Math.round(y + fittedSize + (index * step))}">${escapeDisplay(line)}</tspan>`).join("");
  return `<text fill="${color}" font-size="${fittedSize}" font-weight="${weight}">${tspans}</text>`;
}

function activityLabel(source) {
  if (source.spotify?.song) {
    return `listening to ${source.spotify.song}${source.spotify.artist ? ` by ${source.spotify.artist}` : ""}`;
  }
  const richActivity = source.activities?.find((item) => item.type !== 4);
  const activity = richActivity || source.activities?.find((item) => item.type === 4);
  if (!activity) return "no public activity right now";
  const verbs = { 0: "playing", 2: "listening to", 3: "watching", 4: "status" };
  const verb = verbs[activity.type] || "doing";
  const subject = activity.type === 4
    ? activity.state
    : activity.details || activity.state || activity.name;
  return subject ? `${verb} ${subject}` : "activity is keeping a low profile";
}

export function normaliseLanyard(source) {
  const user = source.discord_user;
  if (!user?.id) throw new Error("Lanyard response is missing the Discord user");
  const guild = user.primary_guild?.identity_enabled ? user.primary_guild : null;
  const validStatuses = new Set(["online", "idle", "dnd", "offline"]);
  const avatarExtension = user.avatar?.startsWith("a_") ? "gif" : "png";
  const avatarUrl = user.avatar
    ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${avatarExtension}?size=256`
    : `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(user.id) >> 22n) % 6}.png`;
  const devices = [
    source.active_on_discord_desktop && "desktop",
    source.active_on_discord_mobile && "mobile",
    source.active_on_discord_web && "web",
    source.active_on_discord_embedded && "embedded",
  ].filter(Boolean);
  const createdAt = Number((BigInt(user.id) >> 22n) + 1420070400000n);
  return {
    id: user.id,
    displayName: user.display_name || user.global_name || user.username,
    username: user.username,
    status: validStatuses.has(source.discord_status) ? source.discord_status : "unknown",
    guildTag: guild?.tag || "",
    guildBadgeUrl: guild?.badge
      ? `https://cdn.discordapp.com/clan-badges/${guild.identity_guild_id}/${guild.badge}.png?size=64`
      : "",
    memberSince: new Date(createdAt).getUTCFullYear(),
    devices,
    activity: activityLabel(source),
    avatarUrl,
  };
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function fetchDataUri(url, fetcher) {
  if (!url) return null;
  try {
    const response = await fetcher(url, {
      headers: { Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,image/*" },
      cf: { cacheEverything: true, cacheTtl: 86400 },
    });
    if (!response.ok) return null;
    const type = response.headers.get("content-type")?.split(";")[0] || "image/png";
    const bytes = new Uint8Array(await response.arrayBuffer());
    return `data:${type};base64,${bytesToBase64(bytes)}`;
  } catch {
    return null;
  }
}

export function renderDiscordCard(data, avatar, guildBadge, compact = false) {
  const statuses = {
    online: { color: "#3ba55d", label: "online" },
    idle: { color: "#faa81a", label: "idle" },
    dnd: { color: "#ed4245", label: "do not disturb" },
    offline: { color: "#747f8d", label: "offline" },
    unknown: { color: "#747f8d", label: "presence unavailable" },
  };
  const presence = statuses[data.status] || statuses.unknown;
  const statusWidth = Math.min(190, Math.max(142, 48 + (presence.label.length * 6.8)));
  const deviceText = data.devices.length ? `${data.devices.join(" + ")}` : "platform not shared";
  const avatarMarkup = avatar
    ? `<image href="${avatar}" x="34" y="32" width="132" height="132" preserveAspectRatio="xMidYMid slice" clip-path="url(#avatar)"/>`
    : `<circle cx="100" cy="98" r="66" fill="#4b3a67"/><text x="100" y="112" fill="#fffaf5" class="sans" font-size="38" font-weight="800" text-anchor="middle">HN</text>`;
  if (compact) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="344" height="164" viewBox="0 0 344 164" role="img" aria-label="${escapeDisplay(data.username)} · ${presence.label}">
    <defs><clipPath id="avatar"><circle cx="100" cy="98" r="66"/></clipPath><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#1b2531"/><stop offset="1" stop-color="#28364a"/></linearGradient></defs>
    <rect x="1" y="1" width="342" height="162" rx="19" fill="url(#bg)" stroke="#526378" stroke-width="1.5"/>
    <g font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif">
    <g transform="translate(-4 -2) scale(.65)">${avatarMarkup}</g>
    <circle cx="92" cy="94" r="9" fill="${presence.color}" stroke="#1b2531" stroke-width="3"/>
    <text x="121" y="30" font-size="12" font-weight="800" fill="#abb1ff">DISCORD   ↗</text>
    ${wrappedText({x:121,y:39,width:205,height:30,value:data.displayName,size:22,weight:800,lineHeight:1})}
    ${wrappedText({x:121,y:71,width:205,height:36,value:"@"+data.username+" · "+presence.label,size:14,color:"#d4c4df",weight:650,lineHeight:1.1})}
    ${wrappedText({x:16,y:112,width:312,height:36,value:data.activity+" · "+deviceText,size:14,color:"#c1b4ce",weight:600,lineHeight:1.1})}
    </g></svg>`;
  }
  const guildX = Math.min(500, 196 + data.displayName.length * 19 + 16);
  const guildIdentity = data.guildTag
    ? `<g transform="translate(${guildX - 636} 8)"><rect x="636" y="45" width="78" height="32" rx="16" fill="#fff" opacity=".08"/>${guildBadge ? `<image href="${guildBadge}" x="648" y="52" width="18" height="18" preserveAspectRatio="xMidYMid meet"/>` : `<path d="M656 51l8 9-8 9-8-9z" fill="#ded5e5" opacity=".9"/>`}<text x="687" y="66" fill="#ded5e5" font-size="11.5" font-weight="800" text-anchor="middle">${escapeDisplay(data.guildTag)}</text></g>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="860" height="206" viewBox="0 0 860 206" role="img" aria-label="Discord profile for ${escapeDisplay(data.username)} , status ${escapeDisplay(presence.label)}" text-rendering="geometricPrecision" shape-rendering="geometricPrecision">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#1b2531"/><stop offset=".55" stop-color="#292e42"/><stop offset="1" stop-color="#203c49"/></linearGradient><linearGradient id="edge" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#5865f2"/><stop offset=".55" stop-color="#7aaed9"/><stop offset="1" stop-color="#9ddce9"/></linearGradient><clipPath id="avatar"><circle cx="100" cy="98" r="66"/></clipPath><style>.sans{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif}.arrow{animation:nudge 1.8s ease-in-out infinite}@keyframes nudge{50%{transform:translateX(5px)}}</style></defs>
  <rect x="1" y="1" width="858" height="204" rx="25" fill="url(#bg)" stroke="url(#edge)" stroke-width="2"/>
  <circle cx="780" cy="20" r="138" fill="#89c9f8" opacity=".065"/><circle cx="710" cy="215" r="118" fill="#9ddce9" opacity=".045"/>
  ${avatarMarkup}<circle cx="148" cy="147" r="17" fill="#171427"/><circle cx="148" cy="147" r="11" fill="${presence.color}" stroke="#fffaf5" stroke-opacity=".3" stroke-width="1"/>
  <g class="sans"><text x="198" y="42" fill="#9ba3ff" font-size="11.5" font-weight="800" letter-spacing="1.35">DISCORD / PUBLIC PRESENCE</text>
  ${wrappedText({ x: 196, y: 51, width: data.guildTag ? guildX - 208 : 390, height: 43, value: data.displayName, size: 31, weight: 800, lineHeight: 1 })}
  <text x="198" y="108" fill="#c8bdd3" font-size="14" font-weight="600">@${escapeDisplay(data.username)}</text>
  <rect x="196" y="124" width="${statusWidth.toFixed(1)}" height="30" rx="15" fill="${presence.color}" opacity=".15"/><circle cx="213" cy="139" r="4.5" fill="${presence.color}"/><text x="225" y="144" fill="#e5ddea" font-size="12" font-weight="800">${escapeDisplay(presence.label)}</text>
  ${wrappedText({ x: 198, y: 162, width: 405, height: 34, value: `${data.activity} · ${deviceText}`, size: 12, weight: 600, color: "#ada1ba", lineHeight: 1.15 })}
  <text x="812" y="42" fill="#a497ae" font-size="11.5" font-weight="800" text-anchor="end">ON DISCORD SINCE ${data.memberSince}</text>${guildIdentity}
  <rect x="638" y="111" width="174" height="48" rx="24" fill="#5865f2"/><text x="669" y="140" fill="#fff" font-size="12" font-weight="800" letter-spacing=".7">OPEN PROFILE</text><text class="arrow" x="777" y="142" fill="#fff" font-size="18" font-weight="800">↗</text></g>
  </svg>`;
}

function fallbackData() {
  return {
    id: DISCORD_USER_ID,
    displayName: "hn",
    username: "hnitch",
    status: "unknown",
    guildTag: "",
    memberSince: "2020",
    devices: [],
    activity: "Lanyard is taking a suspiciously long coffee break",
    avatarUrl: "",
    guildBadgeUrl: "",
  };
}

export function renderVisitorBadge(count, stale = false) {
  const value = Number(count).toLocaleString("en-US");
  const valueWidth = Math.max(60, 22 + value.length * 8);
  const width = 90 + valueWidth;
  const label = `VISITORS: ${value}${stale ? " (last verified count; counter temporarily unavailable)" : ""}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="28" role="img" aria-label="${label}"><title>${label}</title><defs><clipPath id="badge"><rect width="${width}" height="28" rx="14"/></clipPath></defs><g clip-path="url(#badge)"><rect width="90" height="28" fill="#2d3c4e"/><rect x="90" width="${valueWidth}" height="28" fill="#a7d1f0"/></g><g text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="10" letter-spacing="1.1"><text x="45" y="17.5" fill="#e6edf3">VISITORS</text><text x="${90 + valueWidth / 2}" y="17.5" fill="#1b2531" font-weight="bold">${value}</text></g></svg>`;
}

export async function handleVisitorRequest(request, fetcher = globalThis.fetch, cache = globalThis.caches?.default, now = Date.now()) {
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response("method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  // One fixed cache key: query parameters cannot create counter inflation or
  // turn this into an arbitrary URL proxy. Cache failure must not hide a badge.
  const key = new Request(new URL("/__visitor-last-good", request.url));
  let saved = VISITOR_SEED;
  try {
    const cached = await cache?.match(key);
    const candidate = cached && await cached.json();
    if (Number.isSafeInteger(candidate?.count) && candidate.count >= saved.count && Number.isFinite(Date.parse(candidate.checkedAt))) saved = candidate;
  } catch { /* Use the verified seed if the edge cache is empty or unavailable. */ }
  let stale = now - Date.parse(saved.checkedAt) >= 60_000;
  if (request.method === "GET" && stale) {
    try {
      const response = await fetcher(VISITOR_URL, { headers: { Accept: "image/svg+xml" }, signal: AbortSignal.timeout(4_000) });
      if (!response.ok || !response.headers.get("content-type")?.includes("image/svg+xml")) throw new Error("counter unavailable");
      const svg = await response.text();
      const raw = svg.match(/(?:aria-label="|<title>)CURIOUS VISITORS:\s*([\d,]+)/)?.[1];
      const count = raw ? Number(raw.replaceAll(",", "")) : NaN;
      if (!Number.isSafeInteger(count) || count < saved.count) throw new Error("invalid counter value");
      saved = { count, checkedAt: new Date(now).toISOString() };
      stale = false;
      try {
        await cache?.put(key, new Response(JSON.stringify(saved), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=31536000" } }));
      } catch { /* Cache writes are best-effort, not required to serve the SVG. */ }
    } catch { /* Retain the last verified count throughout an upstream outage. */ }
  }
  return new Response(request.method === "HEAD" ? null : renderVisitorBadge(saved.count, stale), {
    headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=60, stale-if-error=86400", "X-Content-Type-Options": "nosniff" },
  });
}

export function shortcutBook(activity) {
  const current = activity?.goodreads?.current;
  const valid = current && /^\d+$/.test(String(current.bookId)) && typeof current.title === "string" && current.title.trim();
  const percent = current?.progress?.percent;
  const page = current?.progress?.page;
  const total = current?.progress?.total;
  const knownPercent = Number.isFinite(percent) && percent >= 0 && percent <= 100;
  const knownPages = Number.isInteger(page) && Number.isInteger(total) && page >= 0 && total > 0 && page <= total;
  const progressLabel = valid && knownPages ? `page ${page} of ${total}${knownPercent ? ` · ${percent}%` : ""}`
    : valid && knownPercent ? `${percent}% read` : "no progress logged yet";
  // Always provide flat, non-null fields. Shortcuts treats JSON null and file
  // contents differently between OS versions; nested key paths are brittle.
  return {
    available: true,
    bookId: valid ? String(current.bookId) : "",
    title: valid ? current.title : "",
    pages: valid ? Number(current.pages) || 0 : 0,
    progress: valid && Number.isFinite(current.progress?.percent) ? `${current.progress.percent}%` : "",
    shortcutPrompt: valid ? `${current.title.trim()}\n\nLast recorded\n${progressLabel}\n\n\nWhere did you stop?\n\nEnter a page number or percentage (%).\n\nDifferent edition? Enter page/total.` : "",
  };
}

export async function handleReadingRequest(request, fetcher = globalThis.fetch, now = Date.now()) {
  if (!["GET", "HEAD"].includes(request.method)) return new Response("method not allowed", { status: 405 });
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, max-age=0", "X-Content-Type-Options": "nosniff" };
  if (request.method === "HEAD") return new Response(null, { headers });
  try {
    const source = `https://raw.githubusercontent.com/hnitch/hnitch/main/data/activity.json?refresh=${now}`;
    const result = await fetcher(source, { headers: { Accept: "application/json", "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(6_000), cache: "no-store" });
    if (!result.ok) throw new Error("feed unavailable");
    const data = await result.json();
    if (!data.goodreads || !("current" in data.goodreads)) throw new Error("invalid feed");
    return new Response(JSON.stringify(shortcutBook(data)), { headers });
  } catch {
    // The app gets an honest unavailable state, never a fabricated active book
    // or an HTML error page that it tries to interpret as a dictionary.
    return new Response(JSON.stringify({ available: false, bookId: "", title: "", pages: 0, progress: "", error: "The current book could not be loaded. Try again shortly." }), { headers, status: 503 });
  }
}

export async function handleRequest(request, fetcher = globalThis.fetch) {
  const url = new URL(request.url);
  if (url.pathname === "/visitors.svg") return handleVisitorRequest(request, fetcher);
  if (url.pathname === "/reading.json") return handleReadingRequest(request, fetcher);
  if (url.pathname !== "/" && url.pathname !== "/discord.svg") {
    return new Response("not found", { status: 404 });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }

  let data = fallbackData();
  let avatar = null;
  let guildBadge = null;
  try {
    const response = await fetcher(LANYARD_URL, {
      headers: { Accept: "application/json", "User-Agent": "hnitch-discord-card/1.0" },
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`Lanyard returned ${response.status}`);
    const payload = await response.json();
    if (!payload.success || !payload.data) throw new Error("Lanyard returned an invalid response");
    data = normaliseLanyard(payload.data);
    [avatar, guildBadge] = await Promise.all([
      fetchDataUri(data.avatarUrl, fetcher),
      fetchDataUri(data.guildBadgeUrl, fetcher),
    ]);
  } catch {
    // The public card remains usable and on-brand during upstream outages.
  }

  const svg = renderDiscordCard(data, avatar, guildBadge, url.searchParams.get("compact") === "1");
  return new Response(request.method === "HEAD" ? null : svg, { status: 200, headers: svgHeaders });
}

export default {
  fetch(request) {
    return handleRequest(request);
  },
};
