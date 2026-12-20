import {bookNoteKey} from './book-notes.js';

function finishTime(book) {
  const time = Date.parse(book.readAt);
  return Number.isFinite(time) ? time : -Infinity;
}

// Keep the full book only for rendered cards. Earlier entries need just enough
// history to recognize an edited review without mistaking it for a new finish.
export function finishedShelf(candidates, previous = {}, currentId, readOrder = []) {
  const history = [...(previous.recent || []), ...(previous.earlier || [])];
  const known = new Map(history.map(book => [book.bookId,book]));
  const priorOrder = new Map(history.map((book,i) => [book.bookId,i]));
  const seen = new Set();
  const ordered = [];
  for (const book of candidates) {
    if (!book.bookId || book.bookId === currentId || seen.has(book.bookId)) continue;
    seen.add(book.bookId);
    const prior = known.get(book.bookId);
    ordered.push(!book.readAt && prior?.readAt ? {...book, readAt:prior.readAt} : book);
  }
  const rank = new Map(readOrder.map((id,i) => [id,i]));
  ordered.sort((a,b) => (rank.get(a.bookId) ?? Infinity)-(rank.get(b.bookId) ?? Infinity) ||
    finishTime(b)-finishTime(a) ||
    (priorOrder.get(a.bookId) ?? Infinity)-(priorOrder.get(b.bookId) ?? Infinity));
  const recent = ordered.slice(0,4);
  const archived = new Map((previous.earlier || []).map(book => [book.bookId,book]));
  for (const book of [...(previous.recent || []), ...ordered.slice(4)]) {
    archived.set(book.bookId,{bookId:book.bookId,title:book.title,readAt:book.readAt || '',key:bookNoteKey(book)});
  }
  for (const book of recent) archived.delete(book.bookId);
  archived.delete(currentId);
  const earlier = [...archived.values()].sort((a,b)=>finishTime(b)-finishTime(a) || a.title.localeCompare(b.title));
  return earlier.length ? {recent,earlier} : {recent};
}
