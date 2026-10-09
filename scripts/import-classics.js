#!/usr/bin/env node
/**
 * Safe Gutenberg-to-Firestore importer.
 * Dry-run by default. Run with --apply only with authorized Admin SDK credentials.
 * Skips unverified authors, missing covers, missing text boundaries, or possible license remnants.
 */
const { initializeApp, applicationDefault } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const APPLY = process.argv.includes("--apply");
const TARGET = 50;
const MAX_CANDIDATES = 150;
const BRAND = /project\s+gutenberg|gutenberg\.org|gutenberg\s+(ebook|license|trademark)/i;
const START = /\*\*\*\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*\*\*\*/i;
const END = /\*\*\*\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*\*\*\*/i;
const words = (text) => text.trim().split(/\s+/).filter(Boolean);
const eligible = (b) => b.copyright === false && b.authors?.length > 0 &&
  b.authors.every((a) => Number.isInteger(a.death_year) && a.death_year < 1956) &&
  b.languages?.length > 0 && b.languages.every((l) => ["en","fr"].includes(l));
function textUrl(b) {
  return Object.entries(b.formats || {}).find(([k, v]) =>
    k.startsWith("text/plain") && typeof v === "string" && !/\.zip(?:$|\?)/i.test(v))?.[1];
}
function clean(raw) {
  const start = START.exec(raw);
  if (!start) throw new Error("No Gutenberg START boundary");
  const from = raw.slice(start.index + start[0].length);
  const end = END.exec(from);
  if (!end) throw new Error("No Gutenberg END boundary");
  const body = from.slice(0,end.index).replace(/\r\n?/g,"\n").trim();
  if (body.length < 8000 || BRAND.test(body)) throw new Error("Unclean Gutenberg content");
  return body;
}
function split(body) {
  const heading = /^\s*(?:(?:chapter|chapitre)\s+(?:\d+|[ivxlcdm]+)(?:[.:\s-].*)?|(?:part|livre)\s+(?:\d+|[ivxlcdm]+))\s*$/i;
  let sections = [], block = [], count = 0, realHeadings = 0;
  for (const line of body.split("\n")) {
    if (heading.test(line) && line.length < 110 && count >= 150) {
      sections.push(block.join("\n")); block=[]; count=0; realHeadings++;
    }
    block.push(line); count += words(line).length;
  }
  if (block.length) sections.push(block.join("\n"));
  const chapters = sections.flatMap((s) => {
    const w = words(s), chunks=[];
    for(let i=0;i<w.length;i+=3000) chunks.push(w.slice(i,i+3000).join(" "));
    return chunks;
  }).filter(Boolean);
  if (!chapters.length || chapters.some((s) => BRAND.test(s) || Buffer.byteLength(s, "utf8") >= 750000))
    throw new Error("Invalid chapter text");
  return {chapters,realHeadings};
}
async function getCandidates() {
  let next = "https://gutendex.com/books?languages=en%2Cfr&copyright=false&sort=popular";
  const result = [], seen = new Set();
  for(let page=0; next && page<60 && result.length<MAX_CANDIDATES; page++){
    const url = new URL(next);
    if (url.protocol!=="https:" || url.hostname!=="gutendex.com") throw new Error("Unsafe API URL");
    const resp = await fetch(url, {signal:AbortSignal.timeout(30000)});
    if (!resp.ok) throw new Error("Gutendex HTTP " + resp.status);
    const json = await resp.json();
    for (const b of json.results) {
      if (eligible(b) && textUrl(b) && b.formats?.["image/jpeg"] && !seen.has(b.id)) {
        result.push(b); seen.add(b.id);
        if(result.length>=MAX_CANDIDATES) break;
      }
    }
    next = json.next;
  }
  return result;
}
async function upload(db,b,chapters){
  const id = "classic-" + b.id, series = db.collection("publishedSeries").doc(id);
  if ((await series.get()).exists) return false;
  const now = new Date().toISOString();
  try {
    let batch=db.batch(), queued=0;
    for(let i=0;i<chapters.length;i++){
      batch.set(db.doc("series/"+id+"/chapters/chapter-"+String(i+1).padStart(4,"0")),{
        chapterNumber:i+1,title:"Chapter "+(i+1),content:chapters[i],images:[],
        coinPrice:0,status:"published",publishedAt:now,wordCount:words(chapters[i]).length,
        estimatedReadTime:Math.max(1,Math.round(words(chapters[i]).length/200))
      });
      if(++queued>=400){await batch.commit();batch=db.batch();queued=0;}
    }
    if(queued) await batch.commit();
    await series.create({
      title:b.title,description:"Public domain text by "+b.authors.map(a=>a.name).join(", "),
      authorId:"",authorName:b.authors.map(a=>a.name).join(", "),coverImage:b.formats["image/jpeg"],
      genres:["Classics"],source:"public_domain",format:"prose",
      language:b.languages[0]==="fr"?"French":"English",contentRating:"General",ageRating:"G",
      updateSchedule:"Complete",totalReads:0,totalBookmarks:0,averageRating:0,
      chapterCount:chapters.length,totalWordCount:chapters.reduce((n,s)=>n+words(s).length,0),
      publishedAt:now,isClassic:true,isPublicDomain:true,creatorPayoutsEnabled:false,
      publicDomainAuthorDeathYear:Math.max(...b.authors.map(a=>a.death_year)),gutendexId:b.id
    });
    return true;
  } catch(e){
    await db.recursiveDelete(db.collection("series").doc(id)).catch(()=>{});
    throw e;
  }
}
(async()=>{
  const candidates = await getCandidates();
  console.log("Eligible candidates:",candidates.length,"mode",APPLY?"APPLY":"DRY RUN");
  const app=APPLY?initializeApp({credential:applicationDefault()}):null;
  const db=app?getFirestore(app):null;
  const audited=[];
  for(const b of candidates){
    if (audited.length >= TARGET) break;
    try {
      const u=new URL(textUrl(b).replace(/^http:/,"https:"));
      if (!u.hostname.endsWith("gutenberg.org")) throw new Error("Unsafe text host");
      const response=await fetch(u,{signal:AbortSignal.timeout(30000)});
      if (!response.ok) throw new Error("Text fetch "+response.status);
      const {chapters,realHeadings}=split(clean(await response.text()));
      const cover=b.formats["image/jpeg"].replace(/^http:/,"https:");
      const head=await fetch(cover,{method:"HEAD",signal:AbortSignal.timeout(15000)});
      if (!head.ok || !head.headers.get("content-type")?.startsWith("image/")) throw new Error("Cover failed");
      const imported=db?await upload(db,b,chapters):false;
      audited.push({id:b.id,title:b.title,chapters:chapters.length,realHeadings,
        maxAuthorDeathYear:Math.max(...b.authors.map(a=>a.death_year)),coverOk:true,brandFree:true,imported});
      console.log("PASS",b.id,b.title,chapters.length,"chapters");
    } catch(error){console.warn("SKIP",b.id,b.title,error.message);}
  }
  console.log("Spot check five:",JSON.stringify([...audited].sort(()=>Math.random()-.5).slice(0,5),null,2));
  console.log("Passed",audited.length,"of",TARGET,"books",APPLY?"(writes attempted)":"(dry run)");
  if(app)await app.delete();
})().catch(e=>{console.error(e);process.exitCode=1;});
