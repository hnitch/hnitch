import {finishedShelf} from './finished-books.js';
import {randomUUID} from "node:crypto";
import {load} from 'cheerio';
import {bookNoteKey} from './book-notes.js';
import confirmedRatings from '../data/book-ratings.json' with {type:'json'};

export function goodreadsReview(text) {
 const review = typeof text === 'string' ? text.trim() : '';
 if (/^(?:r[.\s]*t[.\s]*c|review\s+(?:to\s+come|pending|coming\s+soon))(?:[\s\p{P}]|\p{RGI_Emoji})*$/iv.test(review)) {
  return { review: '', reviewPlaceholder: review };
 }
 return { review };
}

// Only use explicit first-person ratings for this book. Other numbers in the
// review can describe earlier books, an imagined score, or the community rating.
export function statedFractionalRating(review, fullStars) {
 const statements = /\b(?:i(?:'m| am) (?:keeping this(?: book)? at|giving this(?: book)?)|i (?:give|rate) this(?: book)?|my (?:final|overall) rating(?: for this book)? is) (?:a )?(\d\.(?:25|50?|75))(?=\s*(?:stars?\b|\/\s*5\b|rather than giving it the full five stars\b|for now\b|[!?,…]|\.(?!\d)|$))/gi;
 const personalStars = /\bi(?:'m| am) (?:very |really |quite )?(?:happy|satisfied|content) with my (\d\.(?:25|50?|75)) stars?\b(?!\s+(?:for|on|from|out of)\b)/gi;
 const text = review.replace(/’/g, "'");
 const scores = new Set([statements,personalStars].flatMap(pattern =>
   [...text.matchAll(pattern)].map(match => Number(match[1]))));
 if(scores.size!==1)return null;
 const [rating]=scores;
 return rating>fullStars&&rating<fullStars+1?rating:null;
}

function publicRating(fills, review, book, confirmed) {
 const partialStars = fills.filter(fill => fill > 0 && fill < 10);
 const valid = fills.length === 5 && partialStars.length <= 1
  && fills.every((fill, index) => Number.isFinite(fill) && (index === 0 || fills[index - 1] >= fill));
 if (!valid) return { rating: null, ratingSource: 'unavailable' };

 const fullStars = fills.filter(fill => fill === 10).length;
 if (!partialStars.length) return { rating: fullStars, ratingSource: 'public-stars' };

 const stated = statedFractionalRating(review, fullStars);
 if (stated !== null) return { rating: stated, ratingSource: 'review-text' };

 const confirmedForBook = confirmed?.bookId === book.bookId;
 const trusted = confirmedForBook ? confirmed.rating : book.ratingSource === 'numeric-feed' ? book.rating : null;
 if (Number.isFinite(trusted) && Number.isInteger(trusted * 4) && trusted > fullStars && trusted < fullStars + 1) {
  return { rating: trusted, ratingSource: confirmedForBook ? 'confirmed' : 'numeric-feed' };
 }

 // Goodreads uses these fills for drawing stars. The fill can be shown without claiming an exact score.
 return { rating: null, ratingSource: 'unavailable', displayRating: fullStars + partialStars[0] / 10 };
}

// Goodreads activity rows have Pacific wall times without an offset. Compare
// them with zoned shelf timestamps on the same clock, including on UTC runners.
function shelfTime(value) {
 if(typeof value!=='string' || !value.trim())return NaN;
 if(/(?:Z|[+-]\d\d:?\d\d|[A-Z]{3})$/i.test(value)){
  const stamp=Date.parse(value);
  if(!Number.isFinite(stamp))return NaN;
  value=new Date(stamp).toLocaleString('en-US',{timeZone:'America/Los_Angeles'});
 }
 return Date.parse(value.replace(/^(\d{4}-\d\d-\d\d)T/,'$1 ')+' UTC');
}

function ownedActivity(updates) {
 const events=[];
 const now=shelfTime(new Date().toISOString());
 updates('table.newsfeedUpdates tr.update').each((_,el)=>{
  const row=updates(el),action=row.find('.updateAction').first();
  const owner=action.find('a').first().attr('href') || '';
  if(!/^(?:https:\/\/www\.goodreads\.com)?\/user\/show\/178629903(?:-|[/?#]|$)/.test(owner))return;
  const verb=action.text().trim().match(/^haarshaan\s+(rated a book|started reading|did not finish)\b/i)?.[1];
  const id=row.find('.bookTitle').first().attr('href')?.match(/\/book\/show\/(\d+)/)?.[1];
  const date=row.attr('data-timestamp');
  const time=shelfTime(date);
  if(verb && id && Number.isFinite(time) && time<=now)events.push({row,action,id,date,time,verb:verb.toLowerCase()});
 });
 return events.sort((a,b)=>b.time-a.time || Number(a.verb==='started reading')-Number(b.verb==='started reading'));
}

function profileShelf(profile,updates) {
 const shelf=profile('a[href*="shelf=currently-reading"]').filter((_,el)=>{
  const href=profile(el).attr('href');
  try{
   const url=new URL(href,'https://www.goodreads.com');
   return url.origin==='https://www.goodreads.com' && url.searchParams.get('shelf')==='currently-reading'
    && (/^\/review\/list\/178629903(?:-[\w-]+)?\/?$/.test(url.pathname) ||
     (href.startsWith('?') && profile(el).closest('#shelves').length));
  }catch{return false;}
 }).first();
 const label=shelf.text();
 const count=Number(label.match(/\((\d+)\)/)?.[1] ?? NaN);
 if(count===0)return null;
 if(!(count>0))return undefined;
 for(const page of [profile,updates]){
  const heading=page('#currentlyReadingReviews').length?page('#currentlyReadingReviews'):page('h2').filter((_,el)=>/currently reading/i.test(page(el).text())).first().closest('.bigBox');
  const id=heading.find('a[href*="/book/show/"]').first().attr('href')?.match(/\/book\/show\/(\d+)/)?.[1];
  if(id)return id;
 }
}

export function hasPublicShelf(profile,updates=''){
 return profileShelf(load(profile || ''),load(updates || ''))!==undefined;
}

// Only the latest start can take the single current slot. An ended session
// must not uncover an older abandoned start when the feed window changes.
function openStart(events) {
 const start=events.find(e=>e.verb==='started reading');
 if(!start)return;
 if(events.some(e=>e.id===start.id && e.time>=start.time && e.verb!=='started reading'))return;
 if(events.some(e=>e.id!==start.id && e.time===start.time && e.verb==='started reading'))return;
 return start;
}

function latestTime(...dates) {
 return Math.max(...dates.map(shelfTime).filter(Number.isFinite));
}

function confirmedFinish(event,events,book,lastSuccessAt) {
 const started=events.find(e=>e.id===event.id && e.verb==='started reading');
 if(started && event.time<started.time)return false;
 const baseline=latestTime(book.dateAdded,book.activityStartedAt,lastSuccessAt);
 if(!Number.isFinite(baseline))return Boolean(started);
 return event.time>=baseline;
}

function activityBook({row,id},edition) {
 const title=edition?.title || row.find('.bookTitle').first().text().trim();
 const author=edition?.author || row.find('.authorName').first().text().trim();
 if(!title || !author)return;
 const thumbnail=row.find('a[href*="/book/show/"] img').first().attr('src') || '';
 const cover=edition?.cover || (/^https:\/\/i\.gr-assets\.com\/images\//.test(thumbnail)?thumbnail:'');
 // Carry only edition metadata into a reread, never the prior review or progress.
 return {bookId:id,title,author,cover,link:`https://www.goodreads.com/book/show/${id}`,
  pages:edition?.pages || null,published:edition?.published || '',averageRating:edition?.averageRating || null,
  rating:0,review:'',readAt:'',dateAdded:''};
}

function bookFromStart(start,edition) {
 const book=activityBook(start,edition);
 if(book)return {...book,activityStartedAt:start.date,readingSessionId:randomUUID()};
}

// A reader can go straight to Read. Use the first dated rating only for
// a new book, never to reorder an existing review when its text changes.
function newRatingDate(event,events,previous,coverage,listed) {
 const same=events.filter(e=>e.id===event.id);
 if(same.some(e=>e.verb==='did not finish'))return;
 const first=same.at(-1);
 // A review can appear in the feed after a successful profile check.
 // That check's wall time must not disqualify a delayed new rating.
 const latest=latestTime(...(previous?.recent||[]).map(book=>book.readAt));
 const baseline=Number.isFinite(latest)?latest:latestTime(coverage.lastSuccessAt);
 if((listed || first.time>baseline) && first.verb==='rated a book')return first.date;
}

export function parsePublicGoodreads(profileHtml, updatesHtml, previous, metadata = [], observedReviews = new Set(), coverage = {}, shelves = {}) {
 const profile=load(profileHtml || ''), updates=load(updatesHtml || '');
 const events=ownedActivity(updates);
 const known=new Map([...metadata,previous?.current,...(previous?.recent||[])].filter(Boolean).map(b=>[b.bookId,b]));
 const shelfId=shelves.current===undefined?profileShelf(profile,updates):shelves.current;
 coverage.shelfVerified=shelfId===null || known.has(shelfId);
 let current=coverage.shelfVerified ? (shelfId ? {...known.get(shelfId)} : null) : previous?.current ?? null;
 if(current && coverage.shelfVerified){
  if(previous?.current?.bookId!==shelfId){
   delete current.progress;
   current.dateAdded='';
   current.readingSessionId=randomUUID();
  }else if(!Number.isFinite(Date.parse(current.dateAdded))&&!current.readingSessionId){
   current.readingSessionId=randomUUID();
  }
 }
 const archived=new Map((previous?.earlier||[]).map(b=>[b.bookId,b]));
 const recent=[], seen=new Set();
 let ended=false;
 for(const event of events){
  const {row,action,id,date,verb}=event;
  if(seen.has(id))continue;
  seen.add(id);
  if(verb==='did not finish' && !coverage.shelfVerified && current?.bookId===id &&
     confirmedFinish(event,events,current,coverage.lastSuccessAt)){
   current=null;
   ended=true;
   coverage.lastActivityAt=date;
  }
  if(verb!=='rated a book' || (coverage.shelfVerified && id===shelfId))continue;
  const book=known.get(id) || activityBook(event);
  if(!book){coverage.incomplete=true;continue;}
  const reviewRow=row.next('tr.update.no_border');
  const full=reviewRow.find('[id^="freeTextreview"]').first();
  const short=reviewRow.find('[id^="freeTextContainerreview"]').first();
  const text=full.length?full:short;
  const truncated=!full.length && reviewRow.find('[data-text-id]').length;
  const footer=(reviewRow.length?reviewRow:row).next('tr.feedFooterReview');
  const bodyId=reviewRow.find('[id^="reviewTextContainer"]').first().attr('id')?.match(/^reviewTextContainer(\d+)$/)?.[1];
  const footerId=footer.attr('id')?.match(/^update_comment_stuff_Review(\d+)$/)?.[1];
  if(bodyId && footerId && bodyId!==footerId){coverage.incomplete=true;continue;}
  const reviewId=bodyId ?? footerId;
  const listed=shelves.read?.find(item=>item.bookId===id);
  if(listed && reviewId && listed.reviewId!==reviewId){coverage.incomplete=true;continue;}
  const textId=text.attr('id')?.match(/review(\d+)$/)?.[1];
  if(textId && reviewId && textId!==reviewId){coverage.incomplete=true;continue;}
  const copy=text.clone();copy.find('br').replaceWith('\n');
  const review=truncated?'':copy.text().replace(/\s+/g,' ').trim();
  const verifiedText=Boolean(reviewId && review && !truncated);
  const fills=action.find('.staticStar').toArray()
   .map(element=>Number(updates(element).attr('class')?.match(/\bp(10|[0-9])\b/)?.[1]));
  const rating=publicRating(fills,review,book,confirmedRatings[reviewId]);
  const rated=(rating.rating ?? rating.displayRating)>0;
  const transitioned=previous?.current?.bookId===id;
  if(!coverage.shelfVerified){
   if(!reviewId || (!rated && !verifiedText))continue;
   if(transitioned){
    if(!rated || !confirmedFinish(event,events,book,coverage.lastSuccessAt))continue;
    current=null;
    ended=true;
   }
  }
  const started=events.find(e=>e.id===id && e.verb==='started reading');
  const firstRating=started && events.filter(e=>e.id===id && e.verb==='rated a book' && e.time>=started.time).at(-1);
  const existing=archived.has(id) || previous?.recent?.some(item=>item.bookId===id);
  // A dated review and matching shelf entry can also confirm an unrated read.
  const direct=!transitioned && !existing && !started && (rated || (listed && verifiedText)) &&
    reviewId && (verifiedText || footerId) && (!shelves.read || listed)
    ? newRatingDate(event,events,previous,coverage,listed) : undefined;
  const readAt=transitioned ? (firstRating?.date || date) : book.readAt || archived.get(id)?.readAt || firstRating?.date || direct;
  if(!readAt && (!coverage.shelfVerified || !existing)){coverage.incomplete=true;continue;}
  if(transitioned && !coverage.shelfVerified)coverage.lastActivityAt=readAt;
  const {progress,activityStartedAt,...entry}=book;
  if(rated || (!book.rating && !book.displayRating)){
   delete entry.displayRating;
   Object.assign(entry,rating);
  }
  if(verifiedText){
   delete entry.reviewPlaceholder;
   Object.assign(entry,goodreadsReview(review));
  }
  entry.link=reviewId?`https://www.goodreads.com/review/show/${reviewId}`:book.link || `https://www.goodreads.com/book/show/${id}`;
  entry.readAt=readAt || '';
  if(direct)entry.readAtSource='first-rating';
  recent.push(entry);
  // A missing/truncated body can still confirm a rating. Never submit
  // previously saved text to the verifier as if it came from this fetch.
  if(verifiedText || (!reviewRow.length && reviewId && !entry.review && !entry.reviewPlaceholder))observedReviews.add(bookNoteKey(entry));
  else coverage.incomplete=true;
 }
 const start=shelfId===undefined && openStart(events);
 if(start){
  const baseline=latestTime(coverage.lastSuccessAt,coverage.lastActivityAt,current?.dateAdded,
   current?.activityStartedAt,...[...recent,...(previous?.recent||[]),...archived.values()].map(b=>b.readAt));
  if(start.time>baseline){
   const same=current?.bookId===start.id && !current.activityStartedAt;
   const next=same ? {...current,activityStartedAt:start.date} : bookFromStart(start,known.get(start.id));
   if(next){
    current=next;
    coverage.lastActivityAt=start.date;
   }
  }
  coverage.currentFromActivity=current?.bookId===start.id && current.activityStartedAt===start.date;
 }
 if(!recent.length && !coverage.currentFromActivity && !ended && !(coverage.shelfVerified && (events.length || shelves.current!==undefined)))
  throw Error('No verifiable Goodreads activity for this shelf');
 for(const book of previous?.recent||[])if(!recent.some(b=>b.bookId===book.bookId)&&book.bookId!==current?.bookId)recent.push(book);
 // Never reorder from a short or mismatched grid. Every displayed slot must
 // correspond to the same edition and review as the activity or saved card.
 const top=shelves.read?.slice(0,4);
 let readOrder;
 if(top){
  if(top.length===Math.min(4,recent.length) && top.every(({bookId,reviewId})=>
    recent.some(b=>b.bookId===bookId && b.link==='https://www.goodreads.com/review/show/'+reviewId))){
   readOrder=top.map(b=>b.bookId);
  }else coverage.incomplete=true;
 }
 if(!readOrder && previous?.readOrder?.length &&
    previous.readOrder.every(id=>recent.some(b=>b.bookId===id)) &&
    recent.every(b=>previous.readOrder.includes(b.bookId) || archived.has(b.bookId))){
  readOrder=previous.readOrder;
 }
 const result={current,...finishedShelf(recent,previous,current?.bookId,readOrder)};
 if(readOrder)result.readOrder=readOrder;
 coverage.partial=!coverage.shelfVerified || !!coverage.incomplete || result.recent.some(book=>!observedReviews.has(bookNoteKey(book)));
 return result;
}

export function fallbackBookIds(profileHtml, updatesHtml, shelves = {}) {
 const p=load(profileHtml || ''), u=load(updatesHtml || '');
 const shelf=shelves.current===undefined?profileShelf(p,u):shelves.current, events=ownedActivity(u);
 const ids=[shelf===undefined?openStart(events)?.id:shelf,...events.filter(e=>e.verb==='rated a book').map(e=>e.id)];
 return [...new Set(ids.filter(Boolean))];
}
export function parseEdition(html, id) {
 const $ = load(html);
 const data = JSON.parse($('#__NEXT_DATA__').text() || '{}');
 const state = data.props?.pageProps?.apolloState || {};
 const book = Object.values(state).find(b => b?.__typename === 'Book' && String(b.legacyId) === String(id) && b.title);
 const author = state[book?.primaryContributorEdge?.node?.__ref]?.name;
 if (!book || !author) throw Error('Goodreads edition metadata missing or mismatched');

 // Goodreads keeps the community average on the work shared by its editions.
 const work = state[book.work?.__ref];
 const structured = $('script[type="application/ld+json"]').toArray().map(element => {
  try { return JSON.parse($(element).text()); }
  catch { return null; }
 }).find(record => record?.['@type'] === 'Book'
  && (record.name === book.title || record.name === book.titleComplete));
 const averageRating = [work?.stats?.averageRating, structured?.aggregateRating?.ratingValue]
  .map(Number).find(rating => rating > 0 && rating <= 5) ?? null;
 const publicationTime = book.details?.publicationTime;
 const date = new Date(publicationTime || NaN);
 const published = Number.isFinite(date.valueOf()) ? date.toISOString().slice(0, 10) : '';

 return {
  bookId: String(id), title: book.title, author, link: book.webUrl, rating: 0,
  cover: book.imageUrl, pages: Number(book.details?.numPages || structured?.numberOfPages) || null,
  averageRating, published, dateAdded: '', readAt: '', review: '',
 };
}

export async function publicGoodreads(profile, updates, previous, readEdition, observedReviews, coverage = {}, shelves = {}) {
 const known = new Set([previous?.current, ...(previous?.recent || [])].filter(Boolean).map(book => String(book.bookId)));
 const metadata = await Promise.all(fallbackBookIds(profile, updates,shelves).filter(id => !known.has(id)).map(async id=>{
  try {return await readEdition(id);}
  catch {coverage.incomplete=true;return null;}
 }));
 return parsePublicGoodreads(profile, updates, previous, metadata, observedReviews, coverage,shelves);
}

function hasPublicationMonth(value) {
 const published = String(value || '').trim();
 return Boolean(published) && !/^\d{4}$/.test(published) && Number.isFinite(Date.parse(published));
}

export async function refreshGoodreadsMetadata(books, previous, readEdition, { checks = {}, now = new Date() } = {}) {
 const known = new Map([previous?.current, ...(previous?.recent || [])].filter(Boolean).map(book => [book.bookId, book]));
 const metadataChecks = {};
 const refresh = async book => {
  if (!book || !/^\d+$/.test(book.bookId)) return book;
  const { bookId } = book;
  const cached = known.get(bookId);
  const details = {
   averageRating: book.averageRating || cached?.averageRating || null,
   published: hasPublicationMonth(cached?.published) ? cached.published : book.published || cached?.published || '',
  };
  const hours = details.averageRating && hasPublicationMonth(details.published) ? 24 : 1;
  const lastCheck = checks[bookId];
  if (now - Date.parse(lastCheck) < hours * 60 * 60_000) {
   metadataChecks[bookId] = lastCheck;
  } else {
   metadataChecks[bookId] = now.toISOString();
   try {
    const edition = await readEdition(bookId);
    if(book.activityStartedAt){
     details.pages=edition.pages || book.pages;
     details.cover=edition.cover || book.cover;
    }
    details.averageRating = edition.averageRating || details.averageRating;
    details.published = edition.published || details.published;
   } catch (error) {
    console.warn(`warning: Goodreads metadata for ${bookId} unavailable (${error.message})`);
   }
  }
  return { ...book, ...details };
 };
 const [current, ...recent] = await Promise.all([books.current, ...books.recent].map(refresh));
 return { data: { ...books, current, recent }, metadataChecks };
}
