import {tagLayout} from "./tag-layout.mjs";

const xml = value => String(value ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"','&quot;');
function frame(height, title, body, edge="#526378", end="#252532") {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="344" height="${height}" viewBox="0 0 344 ${height}" role="img" aria-label="${xml(title)}">
  <defs><linearGradient id="base" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#192430"/><stop offset="1" stop-color="${end}"/></linearGradient></defs>
  <rect id="frame" x="1" y="1" width="342" height="${height-2}" rx="19" fill="url(#base)" stroke="${edge}" stroke-width="1.5"/>
  <circle cx="304" cy="10" r="76" fill="#a7d1f0" opacity=".045"/>
  <g font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif">${body}</g></svg>`;
}
function line(x,y,text,size=13,color="#c3b8ce",weight=600) {
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}">${xml(text)}</text>`;
}
const facts = fields => fields.filter(Boolean).join(" · ");
const gold="#efd09e", mint="#8edfd4", white="#fffaf5";
const meter = value => `<rect x="16" y="185" width="312" height="6" rx="3" fill="#514c44"/><rect x="16" y="185" width="${3.12*(value || 0)}" height="6" rx="3" fill="${gold}"/>`;

export function compactCard(name, item, art, index, helpers) {
  const {cover,wrappedText,monthYear,reviewChips,rating,appleMusicPath} = helpers;
  const fit = (value,y,size,height,color=white,weight=750,x=121,width=207) =>
    wrappedText({value,x,y,size,width,height,color,weight,lineHeight:1.1});
  if (name==="instagram") {
    return frame(110, "Instagram", `<defs><linearGradient id="ring" x1="0" y1="1" x2="1" y2="0"><stop stop-color="#ffdc80"/><stop offset=".5" stop-color="#fc5b55"/><stop offset="1" stop-color="#c13584"/></linearGradient></defs>
      <circle cx="55" cy="55" r="39" fill="none" stroke="url(#ring)" stroke-width="3"/>${cover({dataUri:art,x:19,y:19,width:72,height:72,radius:36})}
      ${line(113,34,"INSTAGRAM   ↗",12,"#ff9fcb",800)}${line(113,62,"@"+item.username,22,white,800)}${line(113,84,"photos , stories & more",13)}`,"#63566d","#302336");
  }
  if (name==="apple-music") {
    const unknown=item.source==="unavailable";
    const label=unknown?"Awaiting playback":item.isNowPlaying?"Now playing":item.playbackState==="paused"?"Paused":"Recently played";
    const note=unknown?"reconnect to resume":item.stale?"unchanged for 24h+":"updates may lag";
    const album=unknown || item.album==="album metadata not listed" ? "" : item.album?.replace(/ - (Single|EP)$/, " · $1");
    return frame(184,item.title,`<circle cx="74" cy="84" r="49" fill="#100d16" stroke="#504151"/><circle cx="74" cy="84" r="19" fill="none" stroke="#fa243c"/>
      ${cover({dataUri:art,x:16,y:38,width:92,height:92})}
      <g transform="translate(130 14) scale(.72)"><path d="${appleMusicPath}" fill="#fa243c"/></g>
      ${line(154,28,"APPLE MUSIC   ↗",12,"#ff8293",800)}
      ${fit(item.title,37,20,46,white,800,130,198)}${fit(item.artist,85,14,32,"#e6d8ec",700,130,198)}
      ${album?fit(album,119,12,26,"#ceb6cb",550,130,198):""}
      ${line(16,164,facts([label,note]),13,"#d2bff2",650)}`,"#65516c","#302031");
  }
  if (!item) return frame(90,"Shelf status",line(16,29,"SHELF STATUS",12,mint,800)+line(16,63,"not reading anything , rn",20,white,750));
  const film=name.startsWith("letterboxd");
  const current=name==="goodreads-current";
  const badge=current?"CURRENTLY READING":film?`${item.series?"SERIES":"WATCH"} 0${index+1}${item.rewatched?"   ↻ rewatched":""}`:`READ RECEIPT / 0${index+1}`;
  const top=cover({dataUri:art,x:16,y:16,width:90,height:137,radius:8})+
    line(121,28,badge,12,film?mint:gold,800)+fit(item.title,35,21,53,white,800);
  if (film) {
    const stats=item.rewatchStats;
    const change=stats?.previousRating && item.rating && item.rating!==stats.previousRating ? `${stats.previousRating} → ${item.rating}` : "";
    const released=item.releaseDate? (item.releaseUpcoming?"releases ":"released ")+monthYear(item.releaseDate):item.year;
    const meta=facts([released,item.liked && "♥ liked"]);
    const watched=facts([item.watchedDate && "watched "+monthYear(item.watchedDate),stats && `${stats.logged}${stats.partial?"+":""} watches · ${stats.daysApart?stats.daysApart+"d apart":"same day"}`]);
    const y=watched?192:165;
    return frame(y+(item.review?66:33),item.title,top+line(121,108,meta,12.5)+rating(item)+line(274,141,change,12,mint)+
      line(16,181,watched,13,"#b0c3ce")+
      fit(item.review ? `“${item.review}”`:"no written review",y,14,52,"#b0c3ce",550,16,312),"#45657b","#203340");
  }
  const author=fit(item.author,90,14,24,"#c3b8ce",650);
  const pages=item.progress?.total || item.pages;
  const meta=facts([pages && pages+"p", monthYear(item.published),item.averageRating && "GR avg "+Number(item.averageRating).toFixed(2)]);
  if(current) {
    const p=item.progress;
    const progress=p?facts([p.page!=null && `page ${p.page} of ${p.total}`,p.percent+"%"]):"progress not shared yet";
    return frame(207,item.title,top+author+line(121,129,meta,12)+line(16,175,progress,14,gold,750)+meter(p?.percent),"#5d666f","#29251e");
  }
  const {labels,signoff}=reviewChips(item);
  const tags=tagLayout(labels,signoff,193,true);
  const details=facts([item.readAt && "read "+monthYear(item.readAt),pages && pages+"p", item.averageRating && "GR avg "+Number(item.averageRating).toFixed(2)]);
  const missing=item.reviewPlaceholder || (item.review?"read full review ↗":"no written review");
  return frame(tags.svg ? tags.height : 230,item.title,top+author+rating(item)+line(16,179,details,13)+
    `<g id="review-tags" data-start="193">${tags.svg || line(16,211,missing,14)}</g>`);
}

export function introductions(hidden,hero,project) {
  const illustration=hero.match(/<g>\s*<g transform="translate\(637 54\)[\s\S]+?(?=\s*<g class="spark")/)?.[0] || "";
  const logo=project.match(/<g transform="translate\(58 50\)">[\s\S]+?(?=\s*<g class="sans")/)?.[0] || "";
  const header=(title,copy,color=mint)=>line(18,29,title,12,color,800)+line(18,64,copy,23,white,800);
  return {
    hero:frame(150,"hii , i'm hn",`<g transform="translate(44 -4) scale(.34)">${illustration}</g>`+line(18,30,"HN / ONLINE-ISH",12,mint,800)+line(18,72,"hii , i'm hn",34,white,850)+line(18,105,"i build things for screens.",17,"#dce7f0")+line(18,128,"off-screen , books and music.",17,"#dce7f0"),"#6788a6","#294254"),
    project:frame(130,"mealOS",`<g transform="translate(202 -22) scale(.84)">${logo}</g>`+header("FEATURED BUILD    ↗","mealOS",mint)+line(18,92,"meal planning minus the",16)+line(18,113,"spreadsheet-induced spiral.",16),"#315557","#173030"),
    [hidden?"stalk-no-music":"stalk"]:frame(138,"Social directory",header("SOCIAL DIRECTORY   /   0"+(hidden?3:4)+" PUBLIC TRAILS","stalk me , but keep it legal.")+
      line(18,90,"everything else? that’s red , red (cortis)",14)+line(18,117,hidden?"BOOKS   ·   FILMS   ·   PRESENCE":"BOOKS   ·   FILMS   ·   MUSIC   ·   PRESENCE",12,mint,800),"#6788a6","#243746"),
  };
}
