import {load} from 'cheerio';

const owner='178629903';
const origin='https://www.goodreads.com';

// Goodreads embeds the grid as a single quoted HTML string. Decode that
// string only. Never execute third-party JavaScript or use its review snippets.
export function parseGrid(source,shelf) {
 if(typeof source!=='string'||source.length>512_000)return;
 const line=source.trimStart().split('\n',1)[0].trim();
 const encoded=line.match(/^var widget_code = '(.+)'\s*;?$/)?.[1];
 if(!encoded || !source.includes("document.getElementById('gr_grid_widget_"))return;
 let html;
 try{html=JSON.parse('"'+encoded.replaceAll("\\'","'")+'"');}catch{return;}
 const $=load(html);
 const container=$('.gr_grid_container');
 const href=el=>{
  try{
   const url=new URL(el.attr('href'),origin);
   if(url.origin===origin && !url.username && !url.password)return url;
  }catch{}
 };
 const header=href($('h2 a').first());
 const brand=href(container.children('a.gr_grid_branding'));
 if(container.length!==1 || !header || !brand ||
    !/^\/review\/list\/178629903(?:-[\w-]+)?\/?$/.test(header.pathname) ||
    header.searchParams.get('shelf')!==shelf ||
    !/^\/user\/show\/178629903(?:-[\w-]+)?\/?$/.test(brand.pathname))return;
 const rows=container.children('.gr_grid_book_container');
 // Blank responses, challenges and changed markup are not proof of an empty shelf.
 if(rows.length>8 || container.find('img').length!==rows.length ||
    container.contents().toArray().some(node=>node.type==='text' && node.data.trim()) ||
    container.children().not('.gr_grid_book_container,br,a.gr_grid_branding,noscript').length)return;
 const books=[];
 for(const row of rows){
  const link=$(row).children('a');
  if(link.length!==1 || link.children('img').length!==1)return;
  const reviewId=href(link)?.pathname.match(/^\/review\/show\/(\d+)$/)?.[1];
  const src=link.children('img').attr('src') || '';
  const bookId=src.match(/^https:\/\/(?:i\.gr-assets\.com|m\.media-amazon\.com)\/images\/[^?#]*\/books\/[^/]+\/(\d+)\./)?.[1];
  if(!bookId || !reviewId || books.some(b=>b.bookId===bookId || b.reviewId===reviewId))return;
  books.push({bookId,reviewId});
 }
 return books;
}

export async function readGrid(shelf,fetchFeed,options){
 const sort=shelf==='read'?'date_read':'date_added';
 const url=`${origin}/review/grid_widget/${owner}?shelf=${shelf}&sort=${sort}&order=d&num_books=8`;
 try{
  const source=await fetchFeed(url,{...options,headers:{Accept:'text/javascript, application/javascript'}});
  return parseGrid(source,shelf);
 }catch{return undefined;}
}
