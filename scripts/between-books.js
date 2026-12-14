import {FINE_RATING, GOOD_RATING} from "./rating-colors.js";

const headline = "between books...";
// Approved captions, with an intentional line break for the phone layout.
const captions = [
  ["probably staring", "at my bookshelf."],
  ["next obsession", "pending."],
  ["currently accepting", "recommendations."],
  ["still deciding what", "to read next."],
  ["do i start another", "series or behave?"],
  ["another fantasy", "trilogy? surely not."],
  ["tempted to make this", "a bookstore problem."],
  ["looking for something", "to lose sleep over."],
  ["the next five-star read", "is in here somewhere."],
  ["accepting applications", "for my next obsession."],
  ["one standalone", "wouldn’t hurt."],
  ["choosing a book is a", "whole separate hobby."],
  ["nothing to read.", "apparently."],
  ["perhaps buying", "another one will help."],
  ["the reading slump", "allegations are false."],
];

const reactions = {
  good: [
    ["still mentally in", "the last one."],
    ["i miss them already."],
    ["considering making", "this my entire", "personality."],
    ["the book hangover", "is very real."],
  ],
  fine: [
    ["liked it enough.", "moving on."],
    ["i have some thoughts.", "none particularly strong."],
    ["well that happened."],
    ["did i like it ?", "depends when you ask."],
    ["respectfully", "underwhelmed."],
  ],
  bad: [
    ["i would like those", "hours back."],
    ["the bar is on the floor."],
    ["i owe my other unread", "books an apology."],
    ["whoever recommended", "that owes me", "an explanation."],
    ["desperately seeking", "a redemption read."],
    ["well at least it’s over."],
    ["suddenly very", "selective about", "my next read."],
  ],
};

// Only the newest finish can supply a reaction. A missing rating should
// never borrow the community average, an estimated score or an older rating.
function moodFor(latest) {
  const score = latest?.rating;
  if (latest?.ratingSource === "unavailable" || !Number.isFinite(score) || score <= 0 || score > 5) return null;
  if (score >= GOOD_RATING) return "good";
  return score >= FINE_RATING ? "fine" : "bad";
}

const localDate = new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Kuala_Lumpur"});
const firstDay = Date.parse("2026-12-14");

const DAY = 86_400_000;
const REACTION_WINDOW = 6 * 60 * 60_000;

function reactionMood(latest, gap, now) {
  const elapsed = now - Date.parse(gap?.startedAt);
  if (!latest?.bookId || latest.bookId !== gap?.bookId || !(elapsed >= 0 && elapsed < REACTION_WINDOW)) return null;
  return moodFor(latest);
}

// Goodreads finish dates may be date-only, delayed, or lack a time zone.
// Anchor the window to the first sync that actually sees a new finish.
export function nextShelfState(previous, shelf, now) {
  const prior = previous.betweenBooks || {};
  const picks = {...prior.picks};
  if (shelf.current) return {picks};

  const before = previous.goodreads;
  const latest = shelf.recent[0];
  const wasReading = latest?.bookId && before?.current?.bookId === latest.bookId;
  const newFinish = latest?.bookId && before && (wasReading ||
    (latest.readAt && ![...(before.recent || []), ...(before.earlier || [])].some(b => b.bookId === latest.bookId)));
  const gap = newFinish || before?.current || !prior.startedAt
    ? {startedAt:now.toISOString(), bookId:newFinish ? latest.bookId : null}
    : {startedAt:prior.startedAt, bookId:prior.bookId};
  const mood = reactionMood(latest, gap, now);
  // Advance once per finish, even when several consecutive books share a rating.
  if (mood && (newFinish || mood !== prior.mood)) {
    picks[mood] = ((picks[mood] ?? -1) + 1) % reactions[mood].length;
  }
  return {...gap, mood, picks};
}

export function shelfCopy(now = new Date(), recent = [], gap) {
  const mood = reactionMood(recent[0], gap, now);
  const started = Date.parse(gap?.startedAt);
  const anchor = Number.isFinite(started) && started <= now ? started : now;
  // Hour 6 starts the first general caption. Subsequent changes happen at
  // 24h, 48h, etc. from the original observation, even across local midnight.
  const day = (Date.parse(localDate.format(anchor)) - firstDay) / DAY + Math.floor((now-anchor) / DAY);
  const lines = mood ? reactions[mood][gap.picks?.[mood] ?? 0] : captions.at(day % captions.length);
  const aside = lines.join(" ");
  return {lines, aside, alt:`${headline} ${aside}`};
}

// A single illustration, positioned independently of the type at each width.
const illustration = `
  <defs>
    <linearGradient id="mint" x2="0" y2="1">
      <stop stop-color="#8bd8cb"/><stop offset=".22" stop-color="#62b9b3"/><stop offset=".78" stop-color="#438c91"/><stop offset="1" stop-color="#336472"/>
    </linearGradient>
    <linearGradient id="iris" x2="0" y2="1">
      <stop stop-color="#c3b6ff"/><stop offset=".2" stop-color="#ae9cee"/><stop offset=".8" stop-color="#8675c4"/><stop offset="1" stop-color="#665997"/>
    </linearGradient>
    <linearGradient id="paper" x2="0" y2="1">
      <stop stop-color="#b99984"/><stop offset=".38" stop-color="#edcfac"/><stop offset="1" stop-color="#fff0ce"/>
    </linearGradient>
    <radialGradient id="shade"><stop stop-color="#090d1f" stop-opacity=".78"/><stop offset="1" stop-color="#090d1f" stop-opacity="0"/></radialGradient>
    <path id="twinkle" d="M0-8Q.8-.8 6 0Q.8.8 0 8Q-.8.8-6 0Q-.8-.8 0-8"/>
  </defs>
  <ellipse cx="145" cy="144" rx="144" ry="17" fill="url(#shade)"/>
  <g fill="#ffdf9e">
    <path d="M263 19a16 16 0 1 0 16 22 18 18 0 0 1-16-22Z"/>
    <use href="#twinkle" transform="translate(276 24) scale(.6)"/>
    <use href="#twinkle" transform="translate(27 68) scale(1.15)"/>
    <use href="#twinkle" transform="translate(53 30) scale(.55)"/>
  </g>
  <g fill="#c5b9ff">
    <use href="#twinkle" transform="translate(272 103) scale(.75)"/>
    <circle cx="11" cy="92" r="1.5"/><circle cx="223" cy="20" r="1.5"/>
    <circle cx="255" cy="80" r="1.8"/><circle cx="43" cy="49" r="1.6"/>
  </g>

  <!-- Cloth binding, page edges and a ribbon just inside the lower cover. -->
  <g transform="translate(36 104) skewY(4)">
    <path d="M6 0 56-26H209L159 0Z" fill="#7bc6bc"/>
    <path d="M159 0 209-26V4L159 30Z" fill="#367478"/>
    <path d="M159 3 206-21Q202-9 206 3L159 27Z" fill="url(#paper)"/>
    <path d="M162 10 203-11M161 16 193 0M163 22 204 1" stroke="#996c58" opacity=".36"/>
    <path d="M177 9l12-6q3 0 3 6v24l-6-2-6 8V14q0-5-3-5" fill="#f38a72"/>
    <path d="M159 0V30H7Q0 30 0 22V8Q0 0 7 0Z" fill="url(#mint)"/>
    <path d="M14 1v28M19 1v28M140 1v28M145 1v28" stroke="#ffe7a4" stroke-width="1.6" opacity=".84"/>
    <path d="M37 15h27m30 0h27M72 15l7-6 7 6-7 6Z" fill="none" stroke="#ffe7a4" stroke-width="1.5"/>
  </g>
  <g transform="translate(55 85) skewY(-2)">
    <path d="m0 0 34-15h142l-34 15Z" fill="#ffbf8b"/>
    <path d="M142 0 176-15q6-2 6 6V4q0 6-6 9L142 28Z" fill="#b76556"/>
    <path d="M0 0H142Q149 0 149 8V20Q149 28 142 28H0V24H139V4H0Z" fill="#ed9672"/>
    <path d="M3 4H139Q144 4 144 12V17Q144 24 139 24H3Q7 13 3 4" fill="url(#paper)"/>
    <path d="M5 10H117M28 14H144M5 19H95" stroke="#b68c6c" opacity=".48"/>
    <path d="M155-4v26M174-12v26" stroke="#ffd292" stroke-width="2"/>
  </g>
  <g transform="translate(49 47) skewY(6)">
    <path d="M7 0 51-24H191L147 0Z" fill="#c8baff"/>
    <path d="M22-3 54-20H175L144-3Z" stroke="#9b84d4" fill="none"/>
    <path d="M147 0 191-24V5L147 29Z" fill="#685b99"/>
    <path d="M147 3 188-19Q185-7 188 3L147 26Z" fill="url(#paper)"/>
    <path d="M148 11 186-10M149 18 177 3M156 18 186 2" stroke="#af8b79" opacity=".44"/>
    <path d="M147 0V29H7Q0 29 0 21V8Q0 0 7 0Z" fill="url(#iris)"/>
    <path d="M12 1v27m5-27v27M129 1v27m5-27v27" stroke="#ffdfa3" stroke-width="1.7"/>
    <g fill="#fff1bd"><use href="#twinkle" transform="translate(73 15)"/><circle cx="58" cy="15" r="1.6"/><circle cx="88" cy="15" r="1.6"/></g>
    <path d="M30 15H50M96 15H116" stroke="#fff1bd" stroke-width="1.3"/>
  </g>`;

export function renderBetweenBooks(mobile = false, {lines,aside,alt} = shelfCopy()) {
  const [width,height,radius] = mobile ? [344,124,19] : [860,166,23];
  const x = mobile ? 19 : 42;
  const titleY = mobile ? 52 - (lines.length - 2) * 9 : 82;
  const subtitle = mobile
    ? lines.map((line,i) => `<tspan x="${x}" y="${titleY+25+i*18}">${line}</tspan>`).join("")
    : aside;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${alt}">
  <defs>
    <radialGradient id="night" cx="77%" cy="42%" r="77%">
      <stop stop-color="#353653"/><stop offset=".54" stop-color="#212839"/><stop offset="1" stop-color="#19232f"/>
    </radialGradient>
  </defs>
  <rect x=".75" y=".75" width="${width-1.5}" height="${height-1.5}" rx="${radius}" fill="url(#night)" stroke="#435168" stroke-width="1.5"/>
  <g font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif">
    <text x="${x}" y="${titleY}" font-size="${mobile?21:40}" font-weight="800" letter-spacing="${mobile?-.55:-1.1}" fill="#fffaf5">${headline}</text>
    <text x="${x}" y="115" fill="#c4c6da" font-size="${mobile?14:18}" font-weight="500">${subtitle}</text>
  </g>
  <g aria-hidden="true" transform="${mobile?"translate(182 20) scale(.52)":"translate(522 1) scale(.96)"}">${illustration}</g>
</svg>`;
}
