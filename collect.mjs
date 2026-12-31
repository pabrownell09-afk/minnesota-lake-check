// Gathers new bait reports and YouTube videos into data/feed.json. Runs on GitHub every 4 hours.
// Each source fails on its own: old entries stay until they expire, and the error is recorded.
import {mkdir, readFile, writeFile} from 'node:fs/promises';
const OUT = new URL('./data/feed.json', import.meta.url), NOW = Date.now(), DAY = 864e5;
const iso = d => new Date(d).toLocaleDateString('en-CA', {timeZone: 'America/Chicago'});
const age = d => (Date.parse(iso(NOW)) - Date.parse(d)) / DAY;
const MON = ['january','february','march','april','may','june','july','august','september','october','november','december'];
const ENT = {amp:'&', lt:'<', gt:'>', quot:'"', nbsp:' ', rsquo:'’', lsquo:'‘', ldquo:'“', rdquo:'”', ndash:'–', mdash:'—', hellip:'…', frac12:'½', frac14:'¼'};
const text = h => h.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&#(x?)([0-9a-f]+);/gi, (m, x, n) => { try { return String.fromCodePoint(parseInt(n, x ? 16 : 10)); } catch { return ' '; } })
  .replace(/&(\w+);/g, (m, n) => ENT[n] ?? ' ').replace(/\s+/g, ' ').trim();
async function page(u, headers = {}) {
  const r = await fetch(u, {headers: {'User-Agent': 'MinnesotaLakeCheck/1.0', ...headers}, signal: AbortSignal.timeout(30000)});
  if (!r.ok) { const e = Error(`HTTP ${r.status}`); e.status = r.status; throw e; }
  return r.text();
}
// Dates like "Dec. 28" or "December 23, 2026". A date with no year is the most recent one.
export function when(s, now = NOW) {
  const m = s.match(/([A-Z][a-z]{2})[a-z]*\.? (\d{1,2})(?:, (20\d\d))?/); if (!m) return null;
  const mo = MON.findIndex(x => x.startsWith(m[1].toLowerCase())); if (mo < 0) return null;
  let y = m[3] ? +m[3] : new Date(now).getFullYear();
  if (!m[3] && Date.UTC(y, mo, +m[2]) > now + 2 * DAY) y--;
  return `${y}-${String(mo + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}
const BAIT = /\b(spoons?|jigs?|jigging|minnows?|shiners?|fatheads?|chubs?|waxies?|wax ?worms?|spikes|eurolarvae|plastics|tip[- ]?ups?|rattle ?baits?|dead ?sticks?|crankbaits?|spinner rigs?|leech(?:es)?|crawlers?|herring|smelt|suckers?)\b/i;

export function parseMilleLacs(html) {
  const t = text(html), a = t.lastIndexOf("What's biting:"); if (a < 0) throw Error('no "What\'s biting" section');
  const s = t.slice(a + 14, a + 2500).split(/This week last year|Rules this week/)[0].replace(/\s*\[\d+\]/g, '');
  const out = {};
  for (const x of s.split(/(?<=\.) (?=(?:The )?[A-Z][^.]{2,60}\([A-Z][a-z]{2})/)) {
    const d = when((x.match(/\(([A-Z][a-z]{2}[^)]*)\)/) || [])[1] || ''); if (!d) continue;
    (out[d] ??= []).push(x.trim().slice(0, 330));
  }
  if (!Object.keys(out).length) throw Error('no dated reports found');
  return Object.entries(out).map(([d, q]) => ({src: 'mille', lake: '48000200', d, by: 'Fishing Mille Lacs', u: 'https://www.fishingmillelacs.com/ice-report/', q: q.slice(0, 4)}));
}
export function parseArrowhead(html, u) {
  const t = text(html), out = [], re = /Arrowhead Outdoors Fishing Report ([A-Z][a-z]+ \d{1,2}, 20\d\d)/g;
  for (let m; (m = re.exec(t));) {
    const b = t.slice(re.lastIndex).split(/— Arrowhead Outdoors/)[0].slice(0, 3500);
    const q = b.split(/(?<=[.!?]) (?=[A-Z])/).filter(x => (BAIT.test(x) || /\d (?:feet|ft)\b|weed ?lines?/i.test(x) && !/ice (?:now|thick)|of ice/i.test(x)) && x.length > 30 && x.length < 330).map(x => x.replace(/["”\s]+$/, '')).slice(0, 6);
    if (q.length) out.push({src: 'ely', area: 'ELY', d: when(m[1]), by: 'Arrowhead Outdoors, via Fishrapper', u, q});
  }
  return out;
}
async function arrowhead() {
  const home = await page('https://fishrapper.com/'), d = new Date(iso(NOW) + 'T12:00:00Z'), p = new Date(d); p.setUTCDate(0);
  const want = [d, p].map(x => `${MON[x.getUTCMonth()]}_${x.getUTCFullYear()}`), urls = new Set();
  for (const w of want) {
    for (const m of home.matchAll(new RegExp(`href="(?:https?://(?:www\\.)?fishrapper\\.com/|/)?([\\w-]*report[\\w-]*_${w}\\.html)`, 'gi'))) urls.add(m[1]);
    urls.add(`ice_fishing_reports_minnesota_${w}.html`); urls.add(`fishing_report_minnesota_${w}.html`);
  }
  const out = []; let ok = 0;
  const names = await lakeNames();
  for (const f of urls) { const u = 'https://fishrapper.com/' + f; try { const h = await page(u); out.push(...parseArrowhead(h, u), ...parseGuides(h, u, names)); ok++; } catch (e) { if (e.status !== 404) throw e; } }
  if (!ok) throw Error('monthly report page not found');
  return out;
}
/* Lake names from the site's own index, so a report can be matched to its lake. Shared names are skipped. */
const BIGNAMES = [['11014700', /\b(?:lake )?winni(?:e|bigoshish)\b/i], ['11020300', /\bleech lake\b(?! (?:band|reservation|tourism|area))/i], ['04003501', /\b(?:upper )?red lake\b(?! (?:band|reservation|falls|county|river|wildlife|wma))/i], ['39000200', /\blake of the woods\b(?! (?:county|tourism))/i], ['48000200', /\bmille lacs\b(?! (?:band|county|reservation|wma))/i], ['31085700', /\bcut ?foot(?: sioux)?\b/i], ['04003000', /\bcass lake\b(?! (?:area|station))/i], ['27013300', /\blake minnetonka\b/i], ['69037800', /\blake vermilion\b/i]];
export async function lakeNames() {
  const h = await readFile(new URL('./index.html', import.meta.url), 'utf8'), a = h.indexOf('const DATA=') + 11, d = JSON.parse(h.slice(a, h.indexOf('};', a) + 1)), by = {}, big = new Set(BIGNAMES.map(x => x[0].slice(0, 6)));
  for (const l of d.L) { const n = l[1].replace(/\s*\(.*\)/, ''); if (l[0].endsWith('00') && !big.has(l[0].slice(0, 6)) && /^[A-Z][\w.' -]{2,}$/.test(n)) (by[n] ??= []).push([l[0], l[5]]); }
  const M = new Map(); for (const [n, v] of Object.entries(by)) if (v.length === 1 && v[0][1] >= 150) M.set(n, v[0][0]);
  return M;
}
const CATCH = /walleye|crappie|bluegill|sunfish|sunnies|panfish|perch|\bpike\b|northerns|trout|eelpout|burbot|tullibee|whitefish/i, DOING = /\b(?:bit(?:e|ing)|catch(?:ing)?|caught|success|active|producing|keepers|limits?|slow|best|good|decent|fair)\b|\b\d{1,2}(?:-| to )?\d{0,2} ?(?:feet|foot|ft)\b/i, LAW = /regulation|news release|learn more|\bnew limit|walleye limit|\bDNR\b|may keep|season opens|enforcement action|citation|warning|violation|illegal|over ?limit|over the limit|extra line|unattended|license|closed season|investigat|seized|trap(?:ping|per)|deer/i;
export function lakeLines(t, names) {
  const by = {};
  for (const x of t.split(/(?<=[.!?…]”?"?) (?=[“"]?[A-Z])/)) {
    if (x.length < 30 || x.length > 330 || !CATCH.test(x) || !DOING.test(x) || LAW.test(x)) continue;
    const hit = new Set(BIGNAMES.filter(k => k[1].test(x)).map(k => k[0]));
    for (const m of x.matchAll(/\b((?:(?:Big|Little|Upper|Lower|North|South|East|West) )?[A-Z][\w'-]+(?: [A-Z][\w'-]+)?) Lake\b|\bLake ([A-Z][\w'-]+)/g)) { const id = names.get(m[1] || m[2]); if (id) hit.add(id); }
    if (hit.size && hit.size < 3) for (const id of hit) (by[id] ??= []).push(x.replace(/^["“]|["”]$/g, ''));
  }
  return by;
}
/* Fishrapper's dated guide reports for north-central lakes. */
export function parseGuides(html, u, names) {
  const t = text(html), at = [...t.matchAll(/\b((?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, 20\d\d)\b/g)], out = {};
  at.forEach((m, i) => { const d = when(m[1]), s = t.slice(m.index + m[1].length, at[i + 1]?.index ?? t.length); if (/^\s*[—-]? ?Arrowhead/.test(s) || !d) return;
    for (const [lake, q] of Object.entries(lakeLines(s, names))) (out[lake + d] ??= {src: 'fr' + lake, lake, d, by: 'Guide report on Fishrapper', u, q: []}).q.push(...q); });
  return Object.values(out).map(x => ({...x, q: [...new Set(x.q)].slice(0, 3)}));
}
/* Detroit Lakes guide reports: sentences that name a lake, a fish and a depth or structure. */
const DL = [['03038702', /\bbig floyd|\bfloyd\b/i], ['03038100', /\b(?:big|little) detroit\b|\bdetroit lake\b(?!s)/i], ['03057600', /\bbig cormorant/i], ['03035900', /\bsallie\b/i], ['03047500', /\bmelissa\b/i], ['03035700', /\bmunson\b/i], ['03057500', /\bleif\b/i], ['03028600', /\bcotton\b/i], ['03050000', /\bmaud\b/i], ['03050300', /\beunice\b/i], ['03035500', /\bsauers?\b/i]];
export function parseDetroit(html, u, d) {
  const by = {};
  for (const x of text(html).split(/(?<=[.!?…]) (?=[A-Z])/)) {
    if (x.length < 25 || x.length > 320 || !SPOT.test(x) || !/walleye|crappie|bluegill|sunfish|panfish|perch|pike|\bbite|biting/i.test(x)) continue;
    for (const [id, re] of DL) if (re.test(x)) (by[id] ??= []).push(x);
  }
  return Object.entries(by).map(([lake, q]) => ({src: 'dl' + lake, lake, d, by: 'Detroit Lakes area guide report', u, q: q.slice(0, 3)}));
}
async function detroit() {
  const list = await page('https://visitdetroitlakes.com/report-type/fishing/'), out = []; let n = 0;
  const urls = [...new Set([...list.matchAll(/href="(https:\/\/visitdetroitlakes\.com\/reports\/[^"]*?-([a-z]+)-(\d{1,2})-(20\d\d)\/)"/g)].map(m => m[0]))].slice(0, 2);
  if (!/report/i.test(list)) throw Error('report list not found');
  for (const x of urls) { const m = x.match(/"([^"]*?-([a-z]+)-(\d{1,2})-(20\d\d)\/)"/), mo = MON.indexOf(m[2]); if (mo < 0) continue; n++; out.push(...parseDetroit(await page(m[1]), m[1], `${m[4]}-${String(mo + 1).padStart(2, '0')}-${m[3].padStart(2, '0')}`)); }
  if (!n) throw Error('no dated reports found');
  return out;
}
/* YouTube, through Google's official API. 12 searches a run, 6 runs a day: under the free 100. */
export const LAKES = [['04003501','Upper Red Lake',/\bred lake\b/i],['48000200','Mille Lacs',/mille lacs/i],['39000200','Lake of the Woods',/lake of the woods/i],['11020300','Leech Lake',/leech lake/i],['11014700','Lake Winnibigoshish',/winnibigoshish|lake winnie/i],['27013300','Lake Minnetonka',/minnetonka/i],['69037800','Lake Vermilion',/lake vermill?ion/i],['11030500','Gull Lake',/gull lake/i],['04013000','Lake Bemidji',/lake bemidji/i],['04003000','Cass Lake',/cass lake/i],['W02T5O00','Lake Winnebago',/winnebago/i,'Wisconsin'],['W0H9G800','Lake Mendota',/lake mendota/i,'Wisconsin'],['W1FFMC00','Chippewa Flowage',/chippewa flowage/i,'Wisconsin'],['W0TIKS00','Petenwell Flowage',/petenwell/i,'Wisconsin'],['31053200','Pokegama Lake',/pokegama/i],['69069400','Rainy Lake',/rainy lake/i],['69084500','Lake Kabetogama',/kabetogama/i],['82016700','White Bear Lake',/white bear lake/i],['56024200','Otter Tail Lake',/otter ?tail lake/i],['03038100','Detroit Lake',/detroit lakes?\b/i],['21005700','Lake Carlos',/lake carlos/i],['34007900','Green Lake',/green lake/i],['49007900','Lake Alexander',/lake alexander/i],['18037200','North Long Lake',/north long lake/i]];
// Same rule as the page: a video must be about fishing, on ice or open water, not just name the lake.
const FISHY=/\b(?:fish(?:ing|ed|es|erman|ermen|in)?|angl(?:er|ers|ing)|walleyes?|crappies?|bluegills?|sunfish|sunnies|panfish|perch|pike|northerns|musk(?:y|ie|ies)|largemouth|smallmouth|bass|trout|eelpout|burbot|tullibees?|saugers?|catfish|sturgeon|jig(?:s|ging)?|tip[- ]?ups?|first ice|early ice|late ice|ice report|bite report|deadstick)\b/i;
const NOTFISH=/\b(?:real estate|for sale|listing|home tour|house tour|bass (?:guitar|boosted|drop|music)|concert|wedding|drown\w*|homicide|crash|plane|snowmobil\w*|wake ?(?:board|surf)\w*|jet ?ski|sailing|regatta|marathon|hockey|golf|city council|obituary|vlog|kayak tour|drone (?:tour|footage|video))\b/i;
const FISHACT=/\b(?:fish(?:ing|ed|in)|angl(?:er|ers|ing)|jigging|tip[- ]?ups?|bite|biting|caught|catch(?:ing|es)?|limits?|ice report)\b/i;
export const aboutFishing=(h,x='',by='')=>{const T=String(h),X=String(x).slice(0,400);if(/real estate|for sale|\b(?:home|house|cabin|property) tour|bass (?:guitar|boosted|drop)/i.test(T))return false;if(NOTFISH.test(T)&&!FISHACT.test(T))return false;if(FISHY.test(T))return true;return !NOTFISH.test(X)&&FISHACT.test(X)&&FISHY.test(X)&&/fish|angl|outdoor|hunt|bait|resort|guide/i.test(by+' '+T)};
const STATE = /minnesota|wisconsin|\bMN\b|mille lacs|lake of the woods/i;
export function pickVideos(items, lake) {
  return items.filter(x => /^[\w-]{11}$/.test(x.id?.videoId || '')).map(x => ({id: x.id.videoId, d: iso(Date.parse(x.snippet.publishedAt)), h: text(x.snippet.title).slice(0, 140), by: text(x.snippet.channelTitle).slice(0, 60), x: text(x.snippet.description || '')}))
    .filter(v => aboutFishing(v.h, v.x, v.by) && STATE.test(v.h + ' ' + v.x + ' ' + v.by) && (!lake || lake[2].test(v.h + ' ' + v.x)))
    .map(({x, ...v}) => { const l = lake || LAKES.find(k => k[2].test(v.h)); return l ? {...v, lake: l[0]} : v; });
}
async function youtube(key) {
  const ice = [10, 11, 12, 1, 2, 3, 4].includes(+iso(NOW).slice(5, 7)) ? 'ice fishing' : 'fishing', run = Math.floor(NOW / (4 * 36e5));
  const jobs = [[`Wisconsin ${ice} report`], [`Minnesota ${ice}`], [`Minnesota ${ice} report`]];
  for (const l of LAKES.slice(0, 3)) jobs.push([`"${l[1]}" ${ice}`, l]);
  const rest = LAKES.slice(3); for (let i = 0; i < 6; i++) { const l = rest[(run * 6 + i) % rest.length]; jobs.push([`"${l[1]}" ${l[3] || 'Minnesota'} ${ice}`, l]); }
  const out = [];
  for (const [q, lake] of jobs) {
    const u = 'https://www.googleapis.com/youtube/v3/search?' + new URLSearchParams({part: 'snippet', type: 'video', order: 'date', maxResults: 25, regionCode: 'US', publishedAfter: new Date(NOW - 28 * DAY).toISOString().slice(0, 19) + 'Z', q});
    const r = await fetch(u, {headers: {'X-Goog-Api-Key': key}, signal: AbortSignal.timeout(30000)}), j = await r.json();
    if (j.error) { if (out.length) break; throw Error(j.error.message.slice(0, 160)); }
    out.push(...pickVideos(j.items || [], lake));
  }
  await addTips(out, key).catch(() => {});
  return out;
}
// Bait sentences from a video's own description, leaving out shopping links and promotions.
const PROMO = /https?:|www\.|\bcode\b|discount|% ?off|affiliate|\bshop\b|\bbuy\b|sponsor|subscribe|giveaway|amazon|patreon|merch|\.com|@|#/i;
const SPOT = /\b\d{1,2}(?: ?(?:-|–|to) ?\d{1,2})?[ -]?(?:feet|foot|ft)\b(?! of (?:ice|snow))|\b[A-Z][a-z]+ (?:Bay|Point|Reef|Bar|Island|Narrows|Flats?|Hump|Access)\b|\b(?:weed ?lines?|first break|mud flats?|basin|humps?|drop-?offs?)\b/;
// Sentences from a description that name a place, a depth or a kind of structure. The page picks the facts out of them.
export function spotLines(desc) {
  return String(desc || '').split(/\n+|(?<=[.!?]) +/).map(x => x.replace(/\s+/g, ' ').trim()).filter(x => x.length > 20 && x.length < 260 && SPOT.test(x) && !PROMO.test(x)).slice(0, 4);
}
export function tips(desc) {
  return String(desc || '').split(/\n+|(?<=[.!?]) +/).map(x => x.replace(/\s+/g, ' ').trim())
    .filter(x => x.length > 25 && x.length < 260 && BAIT.test(x.replace(/\bLeech\b/g, '')) && !PROMO.test(x)).slice(0, 3);
}
async function addTips(videos, key) {
  const v = videos.filter(x => x.lake), ids = [...new Set(v.map(x => x.id))];
  for (let i = 0; i < ids.length; i += 50) {
    const r = await fetch('https://www.googleapis.com/youtube/v3/videos?' + new URLSearchParams({part: 'snippet', id: ids.slice(i, i + 50).join()}), {headers: {'X-Goog-Api-Key': key}, signal: AbortSignal.timeout(30000)}), j = await r.json();
    if (j.error) return;
    for (const it of j.items || []) { const t = tips(it.snippet?.description); const sp = spotLines(it.snippet?.description); v.filter(x => x.id === it.id).forEach(x => { if (t.length) x.tips = t; if (sp.length) x.sp = sp; }); }
  }
}
export function merge(old, bites, videos) {
  const B = {}, V = {};
  for (const b of [...(old.bites || []), ...bites]) B[b.src + b.d] = b;
  for (const v of [...(old.videos || []), ...videos].filter(v => aboutFishing(v.h, [...(v.sp || []), ...(v.tips || [])].join(' '), v.by))) V[v.id] = {...V[v.id], ...v};
  const byDate = (a, b) => a.d < b.d ? 1 : -1, live = n => x => x.d && age(x.d) >= 0 && age(x.d) <= n;
  return {bites: Object.values(B).filter(live(45)).sort(byDate), videos: Object.values(V).filter(live(28)).sort(byDate).slice(0, 250)};
}
/* Wisconsin DNR fish survey reports that were not on its list when the site was built. Each keeps the day it was first seen. */
export function parseWisconsin(list, site) {
  const a = site.indexOf('const WI=') + 9, w = JSON.parse(site.slice(a, site.indexOf('</script>', a)).replace(/<\\\//g, '</')), known = new Set(w.known), by = {};
  const key = n => n.toLowerCase().replace(/\b(lake|flowage|pond|the|reservoir|millpond)\b|[^a-z0-9 ]/g, '').trim().replace(/ +/g, ' ');
  for (const l of w.L) for (const c of w.co[l[2]].split(', ')) { const k = c.toLowerCase() + '|' + key(l[1]); if (!by[k] || by[k][5] < l[5]) by[k] = l; }
  const out = []; let co = '', n = 0;
  for (const m of list.matchAll(/<(h[1-6]|summary|button|strong|a)\b([^>]*)>([\s\S]*?)<\/\1>/gi)) {
    const s = text(m[3]), c = s.match(/^([A-Z][A-Za-z. ]+?) County$/), u = m[2].match(/href="([^"]+)"/)?.[1];
    if (c && !(u && u.startsWith('#'))) co = c[1].toLowerCase();
    if (!u || !/\.pdf|widen/i.test(u)) continue; n++;
    const url = new URL(u, 'https://dnr.wisconsin.gov').href; if (known.has(hash(url)) || !/^https:/.test(url)) continue;
    const t = s.replace(/\s*\[PDF\]/, ''), name = t.split(/\b(?:early|late|spring|summer|fall|comprehensive|creel|survey|walleye|fishery|fisheries|netting|shocking|electrofishing|panfish|bass|musk\w+|treaty|\d{4})\b|[,:(]/i)[0], l = by[co + '|' + key(name)];
    if (l && key(name)) out.push({lake: l[0], t: t.slice(0, 160), u: url, y: +(t.match(/\b20\d\d\b/g)?.at(-1) || 0)});
  }
  if (n < 100) throw Error('report list not found');
  return out;
}
export const hash = s => { let h = 5381; for (const c of s) h = (h * 33 ^ c.charCodeAt(0)) >>> 0; return h.toString(36); };
export async function run() {
  let old = {}; try { old = JSON.parse(await readFile(OUT, 'utf8')); } catch {}
  const key = (process.env.YOUTUBE_KEY || '').trim(), status = {}, got = {};
  const jobs = {mille: async () => parseMilleLacs(await page('https://www.fishingmillelacs.com/ice-report/')), ely: arrowhead, detroit, youtube: async () => { if (!key) throw Error('no key set'); return youtube(key); }, wisconsin: async () => parseWisconsin(await page('https://dnr.wisconsin.gov/topic/fishing/reports'), await readFile(new URL('./index.html', import.meta.url), 'utf8'))};
  await Promise.all(Object.entries(jobs).map(async ([k, f]) => { try { got[k] = await f(); status[k] = {ok: true, n: got[k].length, at: new Date(NOW).toISOString()}; } catch (e) { got[k] = []; status[k] = {...old.status?.[k], ok: false, error: String(e.message)}; } }));
  const seen = Object.fromEntries((old.wi || []).map(x => [x.u, x])), wi = status.wisconsin.ok ? got.wisconsin.map(x => ({...x, d: seen[x.u]?.d || iso(NOW)})) : old.wi || [];
  const feed = {updated: new Date(NOW).toISOString(), status, ...merge(old, [...got.mille, ...got.ely, ...got.detroit], got.youtube), wi};
  await mkdir(new URL('./data/', import.meta.url), {recursive: true});
  await writeFile(OUT, JSON.stringify(feed, null, 1) + '\n');
  console.log(JSON.stringify(status, null, 1), feed.bites.length + ' reports, ' + feed.videos.length + ' videos');
  if (!status.mille.ok && !status.ely.ok) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url.endsWith(encodeURI(process.argv[1].split('/').pop()))) await run();
