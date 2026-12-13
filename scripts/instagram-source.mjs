// Also used by the Mac settings service. Only read the named public profile,
// without account cookies or a third-party avatar proxy.
import {createHash} from 'node:crypto';

function meta(html, property) {
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = Object.fromEntries(Array.from(tag.matchAll(/\s([\w:-]+)\s*=\s*(["'])(.*?)\2/gs),
      ([,name,,value]) => [name.toLowerCase(),value]));
    if (attrs.property === property) return (attrs.content || '')
      .replace(/&#(?:0*64|x0*40);/gi,'@').replaceAll('&amp;', '&');
  }
  return '';
}

export function instagramOgAvatarUrl(html) {
  const head = html.split(/<\/head>/i,1)[0];
  const title = meta(head,'og:title');
  if (!/(?:^|\s|\()@hnitch(?:\)|\s|$)/i.test(title)) return null;
  try {
    const url = new URL(meta(head,'og:image'));
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !url.hostname.endsWith('.cdninstagram.com')) return null;
    return url.href;
  } catch { return null; }
}

export function verifiedAvatar(bytes) {
  if(bytes.length < 1500 || bytes.length > 35000 || bytes.readUInt16BE(0)!==0xffd8 ||
      bytes.readUInt16BE(bytes.length-2)!==0xffd9) throw Error('Invalid Instagram JPEG');
  // Read dimensions from the JPEG frame header, skipping comments/EXIF.
  for(let i=2; i+9<bytes.length && bytes[i]===0xff;){
    const type=bytes[i+1], size=bytes.readUInt16BE(i+2);
    if(size<2 || i+2+size>bytes.length || type===0xda)break;
    if([0xc0,0xc1,0xc2].includes(type)){
      const height=bytes.readUInt16BE(i+5),width=bytes.readUInt16BE(i+7);
      if(size<8 || width!==height || width<80 || width>2048)break;
      return {
        data:{username:'hnitch',avatarHash:createHash('sha256').update(bytes).digest('hex').slice(0,12)},
        avatarData:'data:image/jpeg;base64,'+bytes.toString('base64'),
      };
    }
    i+=size+2;
  }
  throw Error('Expected a square Instagram profile picture');
}

export async function readInstagramAvatarFromPage(fetcher=fetch) {
  const options={redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)};
  const page=await fetcher('https://www.instagram.com/hnitch/',{...options,headers:{Accept:'text/html'}});
  if(!page.ok)throw Error('Instagram profile returned HTTP '+page.status);
  const url=instagramOgAvatarUrl(await page.text());
  if(!url)throw Error('No verified Instagram profile image for @hnitch');
  const photo=await fetcher(url,{...options,headers:{Accept:'image/jpeg'}});
  if(!photo.ok || !/^image\/jpeg\b/i.test(photo.headers.get('content-type')||''))throw Error('Instagram photo unavailable');
  return verifiedAvatar(Buffer.from(await photo.arrayBuffer()));
}
