// Prints academy / junior programme sentences from Wikipedia driver articles (lead + junior career) for docs/driver-ties.md
const pages = ['Isack_Hadjar','Liam_Lawson','Yuki_Tsunoda','Pierre_Gasly','Carlos_Sainz_Jr.','Alex_Albon','Lando_Norris','Oscar_Piastri','Esteban_Ocon','Franco_Colapinto','Gabriel_Bortoleto','Kimi_Antonelli','Jack_Doohan','Paul_Aron','Jak_Crawford','Frederik_Vesti','Ayumu_Iwasa','Luke_Browning','Victor_Martins','Alex_Dunne','Max_Verstappen','Lance_Stroll','Sergio_Pérez','Valtteri_Bottas','Charles_Leclerc','Oliver_Bearman','Rafael_Câmara','Dino_Beganovic','Zhou_Guanyu','Leonardo_Fornaroli','Nikola_Tsolov','Ryō_Hirakawa','Colton_Herta','Kush_Maini','Ritomo_Miyata','Nico_Hülkenberg','George_Russell_(racing_driver)','Théo_Pourchaire','Joshua_Dürksen','Felipe_Drugovich'];
const kw = /(Junior Team|Driver Academy|Academy|junior programme|Driver Development|Young Driver|development programme|Driver Programme|managed by|on loan|loan|reserve driver|Sauber Academy|protégé)/i;
for (const p of pages) {
  const u = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exintro=1&redirects=1&format=json&formatversion=2&titles=${encodeURIComponent(p)}`;
  try {
    const j = await (await fetch(u, { headers: { 'User-Agent': 'f1-manager-26-research/1.0' } })).json();
    const t = j.query.pages[0].extract || '';
    const s = t.split(/(?<=[.!?])\s+/).filter(x => kw.test(x)).slice(0, 5).join(' ');
    console.log(`\n## ${p}\n${s.slice(0, 900) || '(no match) ' + t.slice(0, 200)}`);
  } catch (e) { console.log(`\n## ${p} ERR ${e.message}`); }
}
