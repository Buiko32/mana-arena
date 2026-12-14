(() => {
  'use strict';
  const paper = 'var(--panel)', wash = 'var(--panel-2)', gold = 'var(--amber)';
  const path = (d, fill = 'none', width = 2.8, stroke = 'currentColor') =>
    `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
  const label = (value, x, y, size) =>
    `<text x="${x}" y="${y}" text-anchor="middle" fill="var(--text)" font-family="Georgia,serif" font-size="${size}" font-weight="bold">${value}</text>`;
  const place = (x, y, scale, shape) =>
    `<g transform="translate(${x} ${y}) scale(${scale}) translate(-32 -32)">${shape}</g>`;
  const spark = (x,y) => place(x,y,.23,path('M32 6 38 26 58 32 38 38 32 58 26 38 6 32 26 26Z',gold,0));
  const die = path('M32 3 57 17V46L32 61 7 46V17Z',wash,4)
    + path('M7 17 32 12 57 17 51 45 32 61 13 45Z',paper,3)
    + path('M32 12 51 45H13Z',wash,3)
    + path('M32 3V12M13 45 7 46M51 45 57 46',paper,3);
  const shield = path('M32 4Q44 13 57 12Q58 47 32 61Q6 47 7 12Q20 13 32 4Z',wash)
    + path('M32 11Q43 18 51 17Q51 42 32 54Q13 42 13 17Q21 18 32 11Z',paper,1.8,gold);
  const badge = (value, x, y) => `<circle cx="${x}" cy="${y}" r="16" fill="${paper}" stroke="currentColor" stroke-width="2.6"/>`
    + label(value,x,y+7,21);
  const glory = points => spark(11,14) + spark(53,14)
    + path('M32 3 51 22H41V34H23V22H13Z',wash)
    + path('M32 12V28M26 18 32 12 38 18', 'none',2,gold)
    + path('M4 42 14 31H50L60 42 50 55H14Z',paper)
    + label('+'+points,32,50,21);
  const scroll = path('M11 48V14Q11 7 18 7H54Q60 7 60 18H48V51Q48 57 42 57H10Q4 57 4 46H35Q35 57 42 57',wash)
    + path('M11 46V14Q11 7 18 7H54Q48 7 48 18V51Q48 57 42 57Q35 57 35 46Z',paper)
    + path('M18 16H40M18 23H34','none',2,gold);
  const icons = {
    reroll: place(32,32,.6,die)
      + path('M7 31A25 25 0 0 1 50 15M50 5V16H39M57 33A25 25 0 0 1 14 49M14 59V48H25','none',4),
    plus: place(25,26,.8,die) + spark(51,11) + badge('+2',45,45),
    floor: place(32,28,.87,shield) + label('8',32,37,26) + path('M16 58H48','none',4),
    double: place(21,23,.68,die) + place(43,41,.68,die) + spark(51,10),
    triple: place(32,19,.58,die) + place(17,44,.55,die) + place(47,44,.55,die),
    win5: path('M7 16 21 26 32 7 43 26 57 16 51 46H13Z',wash)
      + path('M13 46H51V54H13Z',gold,2)
      + path('M32 17 37 25 32 32 27 25Z',gold,1.7)
      + spark(8,9) + spark(56,9) + badge('+5',45,45),
    risk: path('M32 3C37 17 51 17 47 35Q54 31 54 24C66 47 49 61 32 61S-2 47 11 25Q12 33 18 34C14 17 30 18 32 3Z',wash)
      + path('M29 50C19 42 32 33 32 21Q47 37 36 50Z',gold,1.7)
      + path('M3 41H61V58H3Z',paper,2)
      + label('+10',19,54,15) + label('−5',47,54,15)
      + path('M34 44V55','none',1.5,gold),
    win10: glory(10),
    shield5: shield + path('M18 22 32 17 46 22M22 42 32 49 42 42','none',2,gold)
      + label('5',32,41,26) + spark(8,8) + spark(56,8),
    shield10: shield + label('10',32,41,24),
    balance: path('M32 4V53M23 58H41M8 16 32 11 56 16M14 15 4 34H24ZM50 15 40 34H60Z')
      + path('M4 34Q14 51 24 34ZM40 34Q50 51 60 34Z',wash)
      + badge('5',32,46),
    immune: shield + path('M24 30V25A8 8 0 0 1 40 25V30M21 29H43V42H21Z',wash)
      + path('M32 34V37','none',3.5),
    swap: scroll + path('M23 34H57L50 27M57 34 50 41M58 48H24L31 41M24 48 31 55','none',7,paper)
      + path('M23 34H57L50 27M57 34 50 41M58 48H24L31 41M24 48 31 55','none',3.5),
    extra: scroll + badge('+',45,44),
    carry: scroll + path('M24 28H55V61L40 52 24 61Z',wash)
      + path('M40 33V48M33 41 40 48 47 41','none',3.3),
    step: scroll + badge('+1',45,44),
    pact: scroll + path('M32 29H57Q57 44 45 47V54H52V59H37V54H44V47Q32 44 32 29Z',wash)
      + path('M32 32H25Q25 41 36 41M57 32H62Q62 41 53 41') + spark(44,37)
  };
  window.shopIcon = key => `<svg class="shop-icon" viewBox="0 0 64 64" aria-hidden="true" fill="none" stroke-linecap="round" stroke-linejoin="round">${Object.hasOwn(icons,key) ? icons[key] : scroll}</svg>`;
})();
