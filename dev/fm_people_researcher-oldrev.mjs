// Dev tool: save the wikitext of the last revision of a Wikipedia page before a given date.
// Usage: node dev/fm_people_researcher-oldrev.mjs "List_of_Formula_One_drivers" 2026-03-01T00:00:00Z
import { writeFileSync } from 'node:fs';
const UA = { 'User-Agent': 'f1-manager-26-data-check/1.0 (research script; low rate)' };
const [title, before] = process.argv.slice(2);
const q = 'https://en.wikipedia.org/w/api.php?action=query&prop=revisions&titles=' + encodeURIComponent(title) + '&rvlimit=1&rvstart=' + encodeURIComponent(before) + '&rvdir=older&rvprop=ids%7Ctimestamp&format=json&formatversion=2';
const j = JSON.parse(await (await fetch(q, { headers: UA })).text());
const rev = j.query.pages[0].revisions[0];
const t = JSON.parse(await (await fetch('https://en.wikipedia.org/w/api.php?action=parse&prop=wikitext&format=json&formatversion=2&oldid=' + rev.revid, { headers: UA })).text());
const out = new URL('./fm_people_researcher-wiki/' + title.replace(/[^A-Za-z0-9_-]/g, '_') + '_rev' + rev.revid + '.txt', import.meta.url);
writeFileSync(out, t.parse.wikitext);
console.log(rev.revid, rev.timestamp, t.parse.wikitext.length, out.pathname);
