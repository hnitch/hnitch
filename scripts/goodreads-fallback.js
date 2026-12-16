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

function ownedActivity(updates) {
 const events=[];
 updates('table.newsfeedUpdates tr.update').each((_,el)=>{
  const row=updates(el),action=row.find('.updateAction').first();
  const owner=action.find('a').first().attr('href') || '';
  if(!/^(?:https:\/\/www\.goodreads\.com)?\/user\/show\/178629903(?:-|[/?#]|$)/.test(owner))return;
  const verb=action.text().trim().match(/^haarshaan\s+(rated a book|started reading|did not finish)\b/i)?.[1];
  const id=row.find('.bookTitle').first().attr('href')?.match(/\/book\/show\/(\d+)/)?.[1];
  const date=row.attr('data-timestamp');
  if(verb && id && Number.isFinite(Date.parse(date)))events.push({row,action,id,date,verb:verb.toLowerCase()});
 });
 return events.sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));
}

function profileShelf(profile,updates) {
 const label=profile('#shelves a[href*="shelf=currently-reading"]').first().text();
 const count=Number(label.match(/\((\d+)\)/)?.[1] ?? NaN);
 if(count===0)return null;
 if(!(count>0))return undefined;
 const heading=profile('#currentlyReadingReviews').length?profile('#currentlyReadingReviews'):updates('h2').filter((_,el)=>/currently reading/i.test(updates(el).text())).first().closest('.bigBox');
 return heading.find('a[href*="/book/show/"]').first().attr('href')?.match(/\/book\/show\/(\d+)/)?.[1];
}

// Activity timestamps are Goodreads wall times. Compare against starts from
// the same stream first. The saved snapshot is a lower bound for old re-reads.
function confirmedFinish(event,events,book,lastSuccessAt) {
 const started=events.find(e=>e.id===event.id && e.verb==='started reading');
 if(started && Date.parse(event.date)<Date.parse(started.date))return false;
 const baseline=Math.max(...[book.dateAdded,lastSuccessAt].map(Date.parse).filter(Number.isFinite));
 if(!Number.isFinite(baseline))return Boolean(started);
 const stamp=Date.parse(event.date);
 if(/(?:Z|[+-]\d\d:?\d\d)$/.test(event.date))return stamp>=baseline;
 const local=new Date(baseline).toLocaleString('en-US',{timeZone:'America/Los_Angeles'});
 return stamp>=Date.parse(local);
}

export function parsePublicGoodreads(profileHtml, updatesHtml, previous, metadata = [], observedReviews = new Set(), coverage = {}) {
 const profile=load(profileHtml || ''), updates=load(updatesHtml || '');
 const events=ownedActivity(updates);
 const known=new Map([...metadata,previous?.current,...(previous?.recent||[])].filter(Boolean).map(b=>[b.bookId,b]));
 const shelfId=profileShelf(profile,updates);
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
 for(const event of events){
  const {row,action,id,date,verb}=event;
  if(seen.has(id))continue;
  seen.add(id);
  if(verb!=='rated a book' || (coverage.shelfVerified && id===shelfId))continue;
  const book=known.get(id);
  if(!book){coverage.incomplete=true;continue;}
  const reviewRow=row.next('tr.update.no_border');
  const full=reviewRow.find('[id^="freeTextreview"]').first();
  const short=reviewRow.find('[id^="freeTextContainerreview"]').first();
  const text=full.length?full:short;
  const truncated=!full.length && reviewRow.find('[data-text-id]').length;
  const footer=(reviewRow.length?reviewRow:row).next('tr.feedFooterReview');
  const reviewId=reviewRow.find('[id^="reviewTextContainer"]').first().attr('id')?.match(/^reviewTextContainer(\d+)$/)?.[1]
    ?? footer.attr('id')?.match(/^update_comment_stuff_Review(\d+)$/)?.[1];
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
   }
  }
  const started=events.find(e=>e.id===id && e.verb==='started reading');
  const firstRating=started && events.filter(e=>e.id===id && e.verb==='rated a book' && Date.parse(e.date)>=Date.parse(started.date)).at(-1);
  const readAt=transitioned ? (firstRating?.date || date) : book.readAt || archived.get(id)?.readAt || firstRating?.date;
  if(!coverage.shelfVerified && !readAt){coverage.incomplete=true;continue;}
  const {progress,...entry}=book;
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
  recent.push(entry);
  // A missing/truncated body can still confirm a rating. Never submit
  // previously saved text to the verifier as if it came from this fetch.
  if(verifiedText || (!reviewRow.length && reviewId && !entry.review && !entry.reviewPlaceholder))observedReviews.add(bookNoteKey(entry));
  else coverage.incomplete=true;
 }
 if(!recent.length)throw Error('No verifiable Goodreads activity for this shelf');
 for(const book of previous?.recent||[])if(!recent.some(b=>b.bookId===book.bookId)&&book.bookId!==current?.bookId)recent.push(book);
 const result={current,...finishedShelf(recent,previous,current?.bookId)};
 coverage.partial=!coverage.shelfVerified || !!coverage.incomplete || result.recent.some(book=>!observedReviews.has(bookNoteKey(book)));
 return result;
}

export function fallbackBookIds(profileHtml, updatesHtml) {
 const p=load(profileHtml || ''), u=load(updatesHtml || '');
 const ids=[profileShelf(p,u),...ownedActivity(u).filter(e=>e.verb==='rated a book').map(e=>e.id)];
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

export async function publicGoodreads(profile, updates, previous, readEdition, observedReviews, coverage = {}) {
 const known = new Set([previous?.current, ...(previous?.recent || [])].filter(Boolean).map(book => String(book.bookId)));
 const metadata = await Promise.all(fallbackBookIds(profile, updates).filter(id => !known.has(id)).map(async id=>{
  try {return await readEdition(id);}
  catch {coverage.incomplete=true;return null;}
 }));
 return parsePublicGoodreads(profile, updates, previous, metadata, observedReviews, coverage);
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
