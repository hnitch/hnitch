import {hasPublicShelf} from './goodreads-fallback.js';

export const profileUrl='https://www.goodreads.com/user/show/178629903-haarshaan';

// The public page can render the shelf after the initial HTTP response.
// Use a temporary, signed-out Chrome session. Only read this profile and
// fall back to verified updates on a sign-in page, challenge or timeout.
export async function renderedProfile({needActivity=false,launch}={}) {
 if(!launch){
  const {default:puppeteer}=await import('puppeteer-core');
  launch=options=>puppeteer.launch(options);
 }
 const env=Object.fromEntries(['HOME','PATH','LANG','TMPDIR','TZ'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
 const browser=await launch({channel:'chrome',headless:true,pipe:true,timeout:15000,protocolTimeout:20000,env});
 try{
  const page=await browser.newPage();
  await page.goto(profileUrl,{waitUntil:'domcontentloaded',timeout:15000});
  await page.waitForFunction(()=>{
   const link=document.querySelector('a[href*="/review/list/178629903"][href*="shelf=currently-reading"]');
   if(!link)return false;
   if(/\(0\)/.test(link.textContent))return true;
   return !!document.querySelector('#currentlyReadingReviews a[href*="/book/show/"]') ||
    Array.from(document.querySelectorAll('h2')).some(heading=>/currently reading/i.test(heading.textContent)
     && heading.closest('.bigBox')?.querySelector('a[href*="/book/show/"]'));
  },{timeout:12000});
  if(needActivity)await page.waitForSelector('table.newsfeedUpdates tr.update',{timeout:8000});
  const url=new URL(page.url());
  if(url.origin!=='https://www.goodreads.com' || !/^\/user\/show\/178629903(?:-[\w-]+)?\/?$/.test(url.pathname))return '';
  const html=await page.content();
  return hasPublicShelf(html)?html:'';
 }finally{
  await browser.close();
 }
}
