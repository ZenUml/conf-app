// Draws the captured text files as terminal images: node render.cjs <dir with *.txt>
const fs=require('fs'),path=require('path'),sharp=require(process.env.SHARP||'sharp');
const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
(async()=>{for(const f of fs.readdirSync(process.argv[2]).filter(f=>f.endsWith('.txt'))){
 const L=fs.readFileSync(path.join(process.argv[2],f),'utf8').trimEnd().split('\n').map(l=>l.replace('src/lite-full-conversion.tick.spec.ts > ','').replace('functions/conversion/service.spec.ts > ','backend > '));
 const w=Math.max(...L.map(l=>l.length))*8.5+40,h=L.length*20+30;
 const t=L.map((l,i)=>`<text x="20" y="${30+i*20}" xml:space="preserve" fill="${l[0]=='×'||/failed/.test(l)&&l.startsWith('Test')?'#ff7b72':l[0]=='✓'?'#7ee787':'#e6edf3'}">${esc(l)}</text>`).join('');
 await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="Menlo" font-size="14"><rect width="100%" height="100%" fill="#0d1117"/>${t}</svg>`)).png().toFile(path.join(process.argv[2],f.replace('.txt','.png')));
}})();
