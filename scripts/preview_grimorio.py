"""Build an offline fitting room from the actual home, editor and portrait assets."""
import base64
import mimetypes
from pathlib import Path
import re
import sys

STATIC = Path(__file__).resolve().parents[1] / "app" / "static"


def inline_asset(match):
    name = match[1]
    if not name.startswith("grimorio/"):
        return "none"
    data = base64.b64encode((STATIC / name).read_bytes()).decode()
    mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
    return f'url("data:{mime};base64,{data}")'


def preview():
    home = (STATIC / "index.html").read_text()
    front = home[home.index('<section class="codex-front'):home.index('<section id="personal-matches"')]
    front = front[:front.index('<p id="codex-record">')]
    mage = base64.b64encode((STATIC / "grimorio/mage.webp").read_bytes()).decode()
    front = front.replace("/static/grimorio/mage.webp", "data:image/webp;base64," + mage)
    styles = "\n".join((STATIC / name).read_text() for name in
                       ("style.css", "live-arena.css", "fantasy-shell.css", "grimorio.css"))
    styles = re.sub(r"""url\(['"]?([^'")]+)['"]?\)""", inline_asset, styles)
    licenses = "\n".join(path.read_text() for path in sorted((STATIC / "grimorio").glob("*OFL.txt")))
    return """<!doctype html><html lang="it" data-fantasy-ui><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mana Arena · Prova evocatore</title>
<style>""" + styles + """
.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(152px,100%),1fr));gap:1rem}
@media(min-width:900px){
  .gallery{grid-template-columns:repeat(5,minmax(0,1fr))}
  .gallery[data-key=robe],.gallery[data-key=scarf]{grid-template-columns:repeat(3,minmax(0,1fr));max-width:980px}
}
.gallery figure{margin:0;text-align:center}.gallery .arena-hero-frame{--portrait-frame-width:clamp(20px,2.4vw,32px);background:#ebd5a5}
.gallery .arena-hero-caption{display:none}figcaption{padding:.5rem}
</style><body><main class="shell">""" + front + """
<p id="codex-record">Prova libera con tutti gli elementi. Le scelte restano solo in questa pagina.</p>
<button class="button primary" id="arena-summoner-open" hidden>Personalizza evocatore</button>
</div></section>
<div id="comparisons"></div>
<dialog id="arena-summoner-dialog" aria-labelledby="arena-summoner-title"></dialog>
</main><script>""" + (STATIC / "live-arena.js").read_text() + """
const sample={viewer:{id:'demo',name:'Evocatore'},summoner:{hair:'high',robe:'crimson',frame:'ember',theme:'nero'}};
async function demoRequest(url,req){
  if(req.method==='PUT')sample.summoner=JSON.parse(req.body);
  return {ok:true,json:async()=>req.method==='PUT'?sample.summoner:sample};
}
((fetch,location)=>{
""" + (STATIC / "fantasy-shell.js").read_text() + """
})(demoRequest,{pathname:'/profilo/demo'});
function gallery(){
  const arena=window.ManaLiveArena;
  const output=document.getElementById('comparisons');
  output.replaceChildren();
  for(const [key,label,options] of [
    ['frame','Cornici',arena.frames],['robe','Abiti',arena.layerOptions.robe],
    ['scarf','Sciarpe',arena.layerOptions.scarf],['hair','Acconciature',arena.layerOptions.hair]
  ]){
    const heading=document.createElement('h2'),group=document.createElement('section');
    heading.textContent=label;
    group.className='gallery';
    group.dataset.key=key;
    output.append(heading,group);
    for(const [value,title] of Object.entries(options)){
      const frame=document.createElement('figure'),caption=document.createElement('figcaption');
      caption.textContent=title;
      frame.append(arena.portrait('demo',title,{demo:{...sample.summoner,[key]:value}},0),caption);
      group.append(frame);
    }
  }
}
document.addEventListener('fantasy-summoner-changed',gallery);
gallery();
</script><!-- """ + licenses + " --></body></html>"


if __name__ == "__main__":
    Path(sys.argv[1]).write_text(preview(), encoding="utf-8")
