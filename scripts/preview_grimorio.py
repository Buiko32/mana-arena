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
                       ("style.css", "profile-overview.css", "live-scoreboard.css", "live-bets.css",
                        "live-arena.css", "fantasy-shell.css", "grimorio.css", "grimorio-live.css"))
    styles = re.sub(r"""url\(['"]?([^'")]+)['"]?\)""", inline_asset, styles)
    def image(name):
        return "data:image/webp;base64," + base64.b64encode((STATIC / name).read_bytes()).decode()

    arena = (STATIC / "live-arena.js").read_text().replace(
        "/static/live-art/fragment.webp", image("live-art/fragment.webp"))
    brand = home[home.index('<a class="brand"'):home.index('<nav aria-label')].replace(
        '/static/grimorio/seal.webp', image('grimorio/seal.webp')).replace('href="/"', 'href="#home"')
    licenses = "\n".join(path.read_text() for path in sorted((STATIC / "grimorio").glob("*OFL.txt")))
    return """<!doctype html><html lang="it" data-fantasy-ui><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mana Arena · Anteprima locale</title>
<script>""" + (STATIC / "theme.js").read_text() + """</script>
<style>""" + styles + """
.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(152px,100%),1fr));gap:1rem}
@media(min-width:900px){
  .gallery{grid-template-columns:repeat(5,minmax(0,1fr))}
  .gallery[data-key=robe],.gallery[data-key=scarf]{grid-template-columns:repeat(3,minmax(0,1fr));max-width:980px}
}
.gallery figure{margin:0;text-align:center}.gallery .arena-hero-frame{--portrait-frame-width:clamp(20px,2.4vw,32px);background:#ebd5a5}
.gallery .arena-hero-caption{display:none}figcaption{padding:.5rem}
#preview-nav{display:flex;flex-wrap:wrap;justify-content:center;gap:1rem;padding:.65rem;align-items:center;border-bottom:3px double var(--line)}
#preview-nav button{cursor:pointer;font:650 1.1rem var(--serif);border:none;background:none}
#preview-nav button[aria-pressed=true]{color:var(--red);border-bottom:2px solid currentColor}
#preview-profile{max-width:740px;margin:2rem auto}
</style><body class="arena-page"><header id="preview-nav">""" + brand + """
<button data-page="home">Home</button><button data-page="live">Live</button><button data-page="preview-profile">Profilo</button><button id="theme-switch" type="button" role="switch" aria-label="Modalità scura" aria-checked="false"></button></header>
<main class="shell"><div id="home">""" + front + """
<p id="codex-record">Prova libera con tutti gli elementi. Le scelte restano solo in questa pagina.</p>
<button class="button primary" id="arena-summoner-open" hidden>Personalizza evocatore</button>
</div></section>
<div id="comparisons"></div></div>
<section id="live" class="wrap" data-arena-preview>
  <div id="live-games"><article class="arena-enhanced history-match live-detail" hidden>
    <h3 class="live-card-heading live-tournament-heading"><span>🏆 Torneo Fine Anno 2026</span><span class="live-round">Turno 2</span></h3>
    <div class="arena-preview-host"></div>
  </article></div>
  <section id="live-scheduled"><h3>Incontri in programma</h3><div id="live-upcoming">
    <article class="arena-enhanced history-match live-upcoming-card">
      <h4 class="live-card-heading live-tournament-heading"><span>🏆 Torneo Fine Anno 2026</span><span class="live-round">Turno 2</span></h4>
      <div class="arena-preview-host"></div><p class="arena-own-bet">Non puoi puntare sulla tua partita</p>
    </article>
  </div></section>
  <p style="text-align:center"><button id="switch" class="button secondary">Simula la diretta</button></p>
</section>
<section id="preview-profile" class="player-profile-page"><h1>Nicholas</h1>
<section class="profile-recent"><h2>Ultime 5 partite Elo</h2><ol class="profile-recent-matches">
<li><span class="profile-match-outcome win">V</span><span>Nonno</span><strong class="profile-result-elo match-card-elo" data-direction="1">+14 Elo</strong></li>
<li><span class="profile-match-outcome loss">S</span><span>Anna</span><strong class="profile-result-elo match-card-elo" data-direction="-1">−12 Elo</strong></li>
</ol></section><details class="profile-disclosure"><summary>Andamento Elo e storico</summary>
<div>Variazione nelle due partite di esempio · +2 Elo</div></details></section>
<dialog id="arena-summoner-dialog" aria-labelledby="arena-summoner-title"></dialog>
</main><script>""" + arena + """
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
const market={id:'match',players:['a','b'],names:['Nonno','Nicholas'],totals:[0,40],counts:[0,2],quotes:[200,163],
  recent:[{selection:'b',amount:30,name:'Anna'},{selection:'b',amount:10,name:'Bruno'}]};
const game={id:'game',format:'duel',sides:market.names.map((name,i)=>({initial:20,life:i?17:12,members:[{id:market.players[i],name}]}))};
const upcoming=document.querySelector('#live-scheduled'),playing=document.querySelector('#live-games article');
const toggle=document.querySelector('#switch');
function paintMatch(){
  const outfits={a:{hair:'short',robe:'arcane'},b:{hair:'braided',robe:'crimson',frame:'void',...custom}};
  ManaLiveArena.render((playing.hidden?upcoming:playing).querySelector('.arena-preview-host'),market,playing.hidden?null:game,outfits,id=>id);
}
let custom={};
toggle.onclick=()=>{
  playing.hidden=!playing.hidden;
  upcoming.hidden=!playing.hidden;
  toggle.textContent=playing.hidden?'Simula la diretta':'Torna al programma';
  paintMatch();
};
function show(page){
  for(const button of document.querySelectorAll('[data-page]')){
    const visible=button.dataset.page===page;
    document.getElementById(button.dataset.page).hidden=!visible;
    button.setAttribute('aria-pressed',String(visible));
    button.onclick=()=>show(button.dataset.page);
  }
}
document.querySelector('.brand').onclick=()=>show('home');
show('live');
paintMatch();
document.addEventListener('fantasy-summoner-changed',()=>{custom=sample.summoner;gallery();paintMatch()});
gallery();
</script><!-- """ + licenses + " --></body></html>"


if __name__ == "__main__":
    Path(sys.argv[1]).write_text(preview(), encoding="utf-8")
