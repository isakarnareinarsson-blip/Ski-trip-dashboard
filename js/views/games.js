// Games: Isak's own web games, with a picker for the evening and live top scores.
// Scores are only read, with the same public keys the games use in the browser.
import { local } from '../core.js';

const HOME = 'https://isakarnareinarsson-blip.github.io/';
const QUIZ = { url: 'https://jyyzhvyblfpovyxzsqgi.supabase.co', key: 'sb_publishable_cKLNSIwyWlMJ1t3iAhu4IQ_ixoxQHij' };
const ARCADE = { url: 'https://unhfwhjgzfhwqlqzevah.supabase.co', key: 'sb_publishable_UwYMKCovbooTjS6vYA7JWg_M6DJAxNz' };

/** GET makes the server run the call read-only, so looking at scores can never change anything. */
async function read(db, path) {
  const r = await fetch(`${db.url}/rest/v1/${path}`, { headers: { apikey: db.key }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error('scores ' + r.status);
  return r.json();
}
const table = (name, score) => async () => (await read(ARCADE, `${name}?select=name,${score}&${score}=gt.0&order=${score}.desc,updated_at.asc&limit=5`)).map((r) => ({ name: r.name, score: r[score] }));
const daily = (fn) => async () => ((await read(QUIZ, 'rpc/' + fn)).entries || []).slice(0, 5).map((r) => ({ name: r.username, score: r.score }));

const GAMES = [
  { id: 'squad-depth', name: 'Squad Depth',
    text: 'Football trivia where every question has many right answers. The fewer people who picked yours, the more points you get. Two wrong guesses and you are sent off.',
    facts: ['Type your answers', 'Daily five or free play'],
    board: 'Today\'s five questions', unit: 'points', none: 'Nobody has finished today\'s five yet.', load: daily('get_daily_leaderboard') },
  { id: 'rare-breed', name: 'Rare Breed',
    text: 'Animal trivia where every question has many right answers. The fewer people who picked yours, the more points you get. Danish animal names count too.',
    facts: ['Type your answers', 'Daily five or a round of ten'],
    board: 'Today\'s five questions', unit: 'points', none: 'Nobody has finished today\'s five yet.', load: daily('zoo_leaderboard') },
  { id: 'fill-the-world', name: 'Fill the World',
    text: 'Name countries by their first letter and watch each one fill in on the map. No clock, and your map is saved on the phone you play on.',
    facts: ['Type your answers', 'Stop and carry on any time'],
    board: 'Most countries found', unit: 'countries', none: 'No one is on the board yet.', load: table('fill_world_players', 'found') },
  { id: 'relic-hunt', name: 'Relic Hunt',
    text: 'A history quiz where obvious answers score little and obscure ones score up to 100. Five questions, three tries on each.',
    facts: ['Type your answers', 'Daily five or practice'],
    board: 'Today\'s five questions', unit: 'points', none: 'Nobody has finished today\'s hunt yet.', load: daily('hist_leaderboard') },
  { id: 'coil', name: 'Coil',
    text: 'Snake. Eat seeds to grow and speed up, and grab the gold before it disappears. Walls and your own tail end the run.',
    facts: ['Swipe, on-screen pad or arrow keys', 'Solo'],
    board: 'Best runs, all time', unit: 'points', none: 'No scores yet.', load: async () => ((await read(QUIZ, 'rpc/snake_board')).all_time || []).slice(0, 5) },
  { id: 'ember-gates', name: 'Ember Gates',
    text: 'Fly a small dragon through rune gates. Every tap is one flap of the wings, and the gaps get tighter as you go.',
    facts: ['One finger or the space bar', 'Solo'],
    board: 'Best runs, all time', unit: 'gates', none: 'No scores yet.', load: table('dragon_scores', 'best') },
  { id: 'phoenix-run', name: 'Phoenix Run',
    text: 'Steer a phoenix over a sunset sea in 3D. You start with 25 seconds, and every golden ring you fly through buys more time.',
    facts: ['Drag to steer, or mouse and keys', 'Solo', 'Heavy 3D, best on a laptop'],
    board: 'Best runs, all time', unit: 'rings', none: 'No scores yet.', load: table('phoenix_scores', 'best') },
];
const byId = (id) => GAMES.find((g) => g.id === id);

// Which games suit which kind of evening, from how each game really works.
const WAYS = [
  { id: 'pass', name: 'One phone', intro: 'Pass one phone around and take turns.', games: {
    'ember-gates': 'One finger, and a crash ends your turn. The board keeps one name per phone, so note your scores yourselves.',
    'relic-hunt': 'Choose Practice round. Each player gets five random questions, then you compare totals.',
    coil: 'One run each. Reload the page to change the name before the next player.' } },
  { id: 'team', name: 'As a team', intro: 'One phone on the table, everyone shouts answers.', games: {
    'fill-the-world': 'One map for the whole cabin. Leave it and carry on tomorrow on the same phone.',
    'squad-depth': 'Choose Start free play and agree on the answer you think nobody else gives.',
    'rare-breed': 'Play a round of ten questions together and try to beat your best score.' } },
  { id: 'own', name: 'Own phones', intro: 'Everyone plays at the same time and compares scores.', games: {
    'squad-depth': 'Play today\'s five. Everyone gets the same questions and one attempt.',
    'rare-breed': 'Play today\'s five animal questions, then compare scores on the leaderboard.',
    'relic-hunt': 'Start today\'s hunt. Same five questions for everyone, so no peeking.',
    coil: 'Longest snake wins. Today\'s scores have their own board.',
    'ember-gates': 'Most gates wins. Quick to start again after a crash.' } },
];

/* ---------- covers: one drawn scene per game, 320 x 150, fixed markup ---------- */
const COVERS = {
  'squad-depth': `<rect width="320" height="150" fill="#2E8F58"/>
    <path fill="#37A066" d="M20 0h40v150H20zM100 0h40v150h-40zM180 0h40v150h-40zM260 0h40v150h-40z"/>
    <g fill="none" stroke="#EEF1E8" stroke-width="2"><path d="M12 12h296v126H12zM160 12v126M12 40h44v70H12zM12 57h18v36H12zM308 40h-44v70h44zM308 57h-18v36h18z"/><circle cx="160" cy="75" r="23"/><path d="M56 63a16 16 0 0 1 0 24M264 63a16 16 0 0 0 0 24"/></g>
    <circle cx="160" cy="75" r="2.5" fill="#EEF1E8"/>
    <g fill="#10261D"><circle cx="82" cy="52" r="7"/><circle cx="100" cy="66" r="7"/><circle cx="79" cy="75" r="7"/><circle cx="97" cy="86" r="7"/><circle cx="117" cy="79" r="7"/><circle cx="82" cy="99" r="7"/><circle cx="108" cy="103" r="7"/><circle cx="112" cy="50" r="7"/></g>
    <path d="M127 74C165 28 205 26 243 52" fill="none" stroke="#EEF1E8" stroke-width="2.5" stroke-dasharray="1 7" stroke-linecap="round"/>
    <circle cx="250" cy="66" r="10" fill="#F6C945" stroke="#10261D" stroke-width="2.5"/>
    <g transform="translate(272 61)"><circle r="6.5" fill="#fff" stroke="#10261D" stroke-width="1.6"/><path d="M0-3l2.9 2.1-1.1 3.4h-3.6l-1.1-3.4z" fill="#10261D"/></g>`,
  'rare-breed': `<rect width="320" height="150" fill="#35536B"/><path fill="#4B6C85" d="M0 60h320v90H0z"/><circle cx="58" cy="30" r="13" fill="#F1F5F7"/>
    <g fill="#F1F5F7"><circle cx="112" cy="20" r="1.500"/><circle cx="150" cy="38" r="1"/><circle cx="186" cy="16" r="1.500"/><circle cx="20" cy="50" r="1"/><circle cx="270" cy="12" r="1"/></g>
    <path fill="#2B475D" d="M14 64l6 12h-2l6 11h-2l6 11H0l6-11h-2l6-11h-2zM40 54l8 16h-3l8 14h-3l8 14H22l8-14h-3l8-14h-3zM66 66l6 12h-2l6 10h-2l6 10H53l6-10h-2l6-10h-2zM92 58l7 14h-3l7 13h-3l7 13H76l7-13h-3l7-13h-3zM120 68l6 11h-2l6 10h-2l5 10H108l5-10h-2l6-10h-2zM148 60l7 14h-3l7 12h-3l7 12H132l7-12h-3l7-12h-3zM176 52l9 17h-3l9 15h-3l8 15H157l8-15h-3l9-15h-3zM300 48l9 18h-4l9 16h-4l9 16H280l9-16h-4l9-16h-4z"/><path fill="#DFE8EE" d="M0 98c50-8 110 4 170-2s110-4 150 2v52H0z"/>
    <path fill="#122230" d="M206 38l13 26h-5l13 23h-5l13 23H177l13-23h-5l13-23h-5zM238 18l17 33h-7l17 29h-7l17 29H200l17-29h-7l17-29h-7zM272 30l15 29h-6l15 26h-6l14 26H239l14-26h-6l15-26h-6zM306 12l18 35h-7l18 31h-7l18 31H266l18-31h-7l18-31h-7z"/><path fill="#F1F5F7" d="M0 118c60-10 130-2 190-8s100-6 130-2v42H0z"/>
    <g fill="#FFD84D"><circle cx="250" cy="88" r="3.200"/><circle cx="261" cy="88" r="3.200"/></g><g fill="#122230"><circle cx="250.500" cy="88" r="1.200"/><circle cx="260.500" cy="88" r="1.200"/></g>
    <g fill="#C2500F"><g transform="translate(28 140) rotate(70)"><ellipse cy="3" rx="5" ry="4"/><circle cx="-5.500" cy="-2" r="1.900"/><circle cx="-2" cy="-4.800" r="2"/><circle cx="2" cy="-4.800" r="2"/><circle cx="5.500" cy="-2" r="1.900"/></g><g transform="translate(58 126) rotate(70)"><ellipse cy="3" rx="5" ry="4"/><circle cx="-5.500" cy="-2" r="1.900"/><circle cx="-2" cy="-4.800" r="2"/><circle cx="2" cy="-4.800" r="2"/><circle cx="5.500" cy="-2" r="1.900"/></g><g transform="translate(90 137) rotate(75)"><ellipse cy="3" rx="5" ry="4"/><circle cx="-5.500" cy="-2" r="1.900"/><circle cx="-2" cy="-4.800" r="2"/><circle cx="2" cy="-4.800" r="2"/><circle cx="5.500" cy="-2" r="1.900"/></g><g transform="translate(122 123) rotate(72)"><ellipse cy="3" rx="5" ry="4"/><circle cx="-5.500" cy="-2" r="1.900"/><circle cx="-2" cy="-4.800" r="2"/><circle cx="2" cy="-4.800" r="2"/><circle cx="5.500" cy="-2" r="1.900"/></g><g transform="translate(154 133) rotate(70)"><ellipse cy="3" rx="5" ry="4"/><circle cx="-5.500" cy="-2" r="1.900"/><circle cx="-2" cy="-4.800" r="2"/><circle cx="2" cy="-4.800" r="2"/><circle cx="5.500" cy="-2" r="1.900"/></g><g transform="translate(185 120) rotate(65)"><ellipse cy="3" rx="5" ry="4"/><circle cx="-5.500" cy="-2" r="1.900"/><circle cx="-2" cy="-4.800" r="2"/><circle cx="2" cy="-4.800" r="2"/><circle cx="5.500" cy="-2" r="1.900"/></g><g transform="translate(213 127) rotate(55)"><ellipse cy="3" rx="5" ry="4"/><circle cx="-5.500" cy="-2" r="1.900"/><circle cx="-2" cy="-4.800" r="2"/><circle cx="2" cy="-4.800" r="2"/><circle cx="5.500" cy="-2" r="1.900"/></g></g>`,
  'fill-the-world': `<rect width="320" height="150" fill="#DBE7EF"/>
    <path d="M0 38h320M0 75h320M0 112h320M53 0v150M107 0v150M160 0v150M213 0v150M267 0v150" stroke="#CBDAE5" fill="none"/>
    <g transform="scale(.1)" stroke="#E9EFF3" stroke-width="6" stroke-linejoin="round"><path fill="#B9C6D0" d="M1780 1103l-18-2-37-45 47-22 23 11 0 33zM1772 1034l-47 22-17-2-13-47 18 0 0-22 53 26-12-43 21-10 20 12 2 47zM1978 705l-82 41-11-38 5-12 34 6 44-21zM2477 656l-21 25 29 37 3 37-37 32-6-18 28-20 0-24-33-47 6-14-22-17 28-10zM950 788l-7 34-19 16-18-7 13 22-19 15-13-6-5-50-41-9-13-22 19-27-3 28 15-31 17 17 57-3-9 2 19 12-8 8zM2140 444l-6 8 26 7-19 6-6-8-27 16 3 23-11-2-72-55-24 15 0-38 24-5 31 21 27-3 31 32zM1010 1218l-26 12-19-10 1-15 6-23 35 19zM313 306l-1 8-4 3-43-47 2 12-13 0-26-18-76-13-36 21 21-24-82 56-44 12 53-27 6-17-49 5 2-20-31 1 18-2-24-11 45-18 2-12-66-9 72-9-55-24 89-26 141 18 0 96 32 14 18-9zM816 416l35-2 15-23 19 24-28 15-7 14 10 6-37 5-18 41 1-24-5 15-8-5 16 28-11-4 3 14-45 35 8 63-29-48-40-8-21 4 9 13-51-7-25 23 5 15-18-5-20-33-17 7-29-28-97-8-32-21-17-30 9-5-14 1-12-23 10-60-13-23 18 13-1-19 251-4 62 11 53 30-1 37zM1471 349l-23-3 22-14-2-17-19 1 3-13-9 8 7-33 28 10-17 15 50 35-7 18-60 9zM2007 613l1 7-11 23-33-16 24 1 17-19zM1843 395l-29 14-13-4-17-11-18 20-14-2 17-10-9-16-23-3-34 3-6-4 3-7 10-25 74-6 76 26zM1804 885l-31 0-9 4 12-50 28-7 9 24zM2004 454l24-15 72 55-48 18-37-27-29 9-11-31 18-7-20-7zM1873 452l17 4 12 14 1 1-1 25-21 1-59 12 1-10-78 2-12-34 66-20zM1600 537l-18 30-18-37 9-32 23-1-9 30zM2406 668l7 28 22-9 13 10 4 31-26 9 5 18-24-18-10 32 27 42-18-2-17-18 4-20 1-63-13-22zM1795 970l-20-12-12-38 10-21 0-14 31 0 48 37 11 59-50 11zM2111 496l-3-23 27-16 6 8-16 7 40 1 11 22-29 6-7-18zM1822 509l59-12-33 38-27 6 1-7 1-12zM1582 391l0 2 1 2 7 2-31 10-9-3 15-14zM1003 820l-4 31-17 4-14-22 7-15zM1804 832l-28 7-31-16-30-37 10-17 54 6 14-25 12 28-10 16 21 25zM1805 778l-12-28-14 25-54-6-10 17-12-23-9-19 19-30 0-38 10-25 108 0 15 40-14 10-5 28zM2647 490l16-9 7 35-24 9zM1873 892l3-58 28-9 28-32 8-33 21-6 2 14-22 44zM1940 760l-8 33-37-10-9-20 3-6 10 11zM1700 375l-3 7-46 4-1-6 17-10zM1402 788l-11 16-16-22 18-9zM1702 424l-3 20-8 0-11-6-10-7-2-13-1-11 12-2zM1384 724l8 24-21-2-27 3-1-7 27-3-25-3-9-12 9-11 18-8zM1968 681l-44 21-34-6-5 12-75-119 3-13 38-29 67 31 18 6 21 38 5 2 2 3 33 16-2 28zM2112 98l-102 30-26-5 68-25zM1998 128l10 1-10 13 21 12-56-10zM2383 58l22 4-6 10-57-7zM2769 102l48 4-57 8-17-11zM2793 321l18 58-15-5 5 29-14 4zM1801 405l13 4 12 7-24 6-11-10zM1752 412l14 2-11 15-53-5-23-19 24-19 34-3zM1416 448l23 4-11 44-14 1zM1710 350l-10 25-33-5-37-13-5-30 0-1 0-1 49-5 28 1 7 4zM2596 685l13 15-7 30 19 4 2 13-36-24zM2641 780l-6 38-15-23-16 9zM967 1080l2 20 33 19-3 16-10 19-26-1 8-21-45-31 8-26zM2777 967l0-66 60 35-3 14 33 29-28-2-38-26-13 7 11 8zM792 786l-5 15-11-18-12 17-22-8 3-15zM2193 511l3 6-28 5 12 25-31 43-21 8 13 28-26 6-17-18-43 4 16-20-22-27 48 0 44-43 2-21 30-9zM1978 705l-10-24 27-10 2-28 11-23 31 28-18 33zM2663 481l-16 9-18-4 8-5-11-14 56-26 2 3-29 26zM1619 735l4 6 5 17-25 44-19 4-11 20-22 5-15-21-16 0 8-55 10-20 45 9zM1619 735l-36 9-45-9-10 20-11-2-20-30 33-8 4-35 70-45 28 5 4 62zM739 722l-4 41-19-1-15-20zM3069 1295l11 5-32 42-39 1 53-53zM3071 1230l25 28 22 0-29 40-14-23 11-23zM1550 358l-16-7 5-15 22-4zM2296 591l-1 15-47-12-25-13 9-14zM1708 1054l17 2-39 5-9 66 0 37-32 2-43-116zM1780 1103l15-25 0-33-23-11 25-17 19 32-3-57 50-11 1 51-54 43 8 45-24 16 0 12-7 0-1-9zM1475 517l9 31-23 4-45 41-24 8-31 55-20 0 23-49 39-32 8-32 31-33zM1416 593l0 4 1 13-31 0-9 47-37 6 1-7 20 0 31-55zM2294 374l41-17 46 11 13-24 89 28 73-5-9 20 26-1 12 13-72 17-14 23-49 12-78-11-10-16-40-10-5-25zM1737 383l23 3 9 16-17 10zM1384 724l-21-19-18 8-5-50 37-6 9-47 31 0-1-13 36 23-16 0 9 97zM1392 748l-8-24 61-7-9-97 16 0 82 60-4 35-33 8-39 16-13 29-22 3-10-23zM2406 809l18 2 12 50-20-16zM2564 832l-15-2-13 30-36 6-8-12 15 6 25-32 9-3 1 0 19-21 19 17zM1797 1017l-2-47 18 22 3 57zM1702 321l-14-9-1-8 50 4-7 15-21 2zM1582 567l18-30 69 29 23-27 32 13-1 99-10 25-81-36-28-5-23-26zM1391 804l11-16 16 10 9 32zM1737 308l-50-4 6-16 24-3 27 4 7 14zM2424 647l22 17-6 14 33 47-21 3-4-31-13-10-22 9-7-28 9-13zM2141 465l19-6-26-7 6-8 30-10 55 11-60 28-40-1zM1821 541l27-6 3 12-38 29 0-2 5-20 1-9zM1430 314l-8 7 17 3-1 19-37 4 15-9-11 1 9-6-10-11zM1881 497l21-1 14 14-8 19 29 40-5 0-14 9-67-31-3-12zM1986 494l29-9 37 27-3 59 22 27-16 20-38-6-9-14-24 4-33-35-14 2-29-40 8-19-14-14 1-25 12 8 3-1 14-8 8 13 20 17zM1697 382l6 4-24 19-12 2-21-6-4-4 9-11zM739 722l-38 20-4-4-14-10 10-14zM943 822l7-34 25 30-7 15 14 22-25 6zM1402 788l-9-15-18 9-16-19 12-17 21 2 21 0 10 23-5 27zM657 726l16-15-5-18 17 0 2 20 6 1-10 14-7 7zM1735 450l-3 10-31 2 13 24-8 17-19-14 19-3-29-16 9-11 18-5zM1495 761l11 52-39 10 0-1 1 0 3-44-1-15zM1582 391l-17-1 4-14-16-5-2-7-1-6 11-26 23-3-10-13 10 0 41 11 5 30-25 5 16 16-7 13zM1890 456l-17-4-14-20 59 16-13 6zM1616 853l10 41-25 4-4 16-22-33 8-17 15 0 0-12zM1565 390l-15 14 9 3 5 22-1 0 0 0-32 2-6 12-14-1-3-1-29-8 6-30-32-23 30-1-4-10 20 2 19-17 30 16 5 1 16 5zM999 851l4-31 23 13-11 19zM1715 205l-5-22-27-11 39 4 26-15 11 11 9 54 14 8-34 24-58 0 1-27 35-18zM1816 819l-21-25 10-16 22-49 33-2 21 21-6 15 11 0 9 20 37 10-28 32-28 9-34 3zM1744 289l-27-4-8-13 41-3zM1827 729l5-28 14-10 11 30 30 24-6 3-21-21zM811 876l-34 49-12-16-5-23 19-26zM1667 370l-17 10-29-2-16-16 25-5zM751 639l70 30-32 3 4-8-42-20-27 8zM1619 411l27-10 21 6 1 11-29-3 16 22zM1423 771l22-3 26 10-3 44-41 8-9-32zM745 777l-3 15-26-30 19 1zM1775 958l-21 10 12 43-53-26-16 3-4-39-38 8-10-22-31-1-8-1 8-11 27-9 24-74 8-17 26 10 46-9 31 16-12 50-5 13 4 18zM1597 914l4-16 25-4-10-41 27-2 3-12 19 0-24 74-27 9-9 3zM847 754l-19 27 13 22 41 9 5 50-27-5-1 61-1-16-26-3-21-23-32-16 16-25-8-34 5-15 5 8 18-33zM2477 656l-25-19-28 10-9 8-18-6-3-20-12 2 11-29-13-15-11-12-41 17-24 4-8-5-64-24-21-11-8-43-10-2-20-13 3-3-11-22 60-28-3-27 24-3 4-21 23 1 16-20 5-1 23 15 5 25 40 10 10 16 78 11 49-12 14-23 72-17-12-13-26 1 9-20 24-2 15-33 43 2 17 33 31 22 34-6-14 32-20 3-4 23-56 26-29 13 10-18-10-4-32 21 15 17 31-2-32 26 24 31-16-2 16 11-15 7 17 3-22 46-49 29-2 0-4 3-1 1-30 19-2-12zM1713 676l0 38-19 30 9 19-67 35-13-57-4-6 17-33-4-62zM1715 786l30 37-46 9-26-10-8 17-19 0-3 12-16-38 9-15 67-35zM1573 826l11-20 19-4 25-44-5-17 13 57-9 15 16 38-27 2-18-1-13-1zM2473 725l0 24-28 20-14-14-5-18 26-9zM2406 668l-25 18 13 22-1 63-9-65-8-9-24 14-2-34-15-14 2-12 43-64 13 15-11 29 12-2 3 20 18 6zM1504 763l-9-2-25 2 1 15-26-10 13-29 39-16 20 30zM1750 447l-15 3-31 4-5-10 3-20 53 5zM1725 1056l37 45-35 35-22-4-12 16-16-21 9-66zM1670 431l-7 10-7-3-1-1-16-22 29 3zM864 1053l-1-67 38-13 4 23 40 19 3 25 17 0 2 40-33-5-8 26-33-4-8 10zM1510 811l-6-48 13-10 11 2-8 55zM1784 344l-74 6-1-25 21-2 7-15 14-5 25 6 17 22-13 4zM2305 650l-6-46 37 17-12 13 13 17-2 12-16-29-3 18zM1940 483l-8-13-14 8-13-24 13-6 19 0 16 16zM1582 393l0-2 32 0 7-13 29 2 1 6-9 11-22 4-30-4-7-2zM972 1182l-6 23 14 46-13 15-38 4-1 21-25 0 14 18-12 0-6 24-18 10 16 20-29 21 5 24-32-4-14-25 22-51-9-20 20-85-6-31 31-85 8-10 33 4 45 31-8 21 26 1 10-19 7 16zM871 1433l1-22 31 20zM1713 985l0 22-18 0 13 47-106-4 19-55-7-61 31 1 10 22 38-8 4 39zM1573 498l-9 32 18 37-1 42 23 26-70 45-82-60-36-23 0-4 45-41 23-4-9-31zM2100 494l11 2 29-13 7 18 29-6-3 3-30 9-2 21-44 43-48 0 3-59z"/><path fill="#0F9D6B" d="M1599 273l14-23-7-23 17-5 25-39 35-11 27 11 5 22-61 33-2 19 16 8-25 13-3 25-27 7zM1479 433l29 8 3 1 14 1-49 57-32 8-16-12 11-44-23-4-4-13 13-6zM1762 1101l18 2 6 36-11 8 12 1 7 0-45 63-72 18-14-5-18-58 32-2 0-37 16 21 12-16 22 4zM859 918l-26 9-10 24 7 19 24 1-1 16 10-1 1 67-9 8-53-43-44-82 7-27 12 16 34-49 21 23 26 3zM1683 172l-35 11-25 39-17 5 7 23-14 23-7-7-37 17-9-6 8-9-12 4 17-14-17 9-1-14 24-2-25-6 59-20-16 0 49-42 88-31 56 12-17 8-11-11-26 15zM1685 57l58 4-39 7-42-7zM1648 61l42 12-43 22-24-10 26-4-29-1 28-6-33 4-22-16 51 8zM431 543l97 8 29 28 17-7 20 33 18 5-6 35 17 38 40 4 11-26 29-7-10 32-8 7-17 0 5 18-16 15-19-17-31 3-66-34-7-34-73-91-10-3 2 17 42 74-45-49 9-7zM1804 885l9-29-9-24 12-13 26 18 34-3-3 58-21 30zM2803 425l18 8-23 14-25-6-4 11 14-40zM2779 453l7 20-15 43-32 2-10 16-9-13-34 8 67-33zM1559 407l31-10 30 4 0 9-13 2 1 12 55 41-14-2-8 25-3-21-50-40-24 2zM2373 821l65 51 21 34-2 28-38-27-56-82zM2631 864l-43 8 4 17 26-7-19 12 13 25-11 4-9-21-10 30-7-30 14-37zM2472 936l47 9 18 19-74-14-11-7zM2492 854l8 12 36-6 13-30 15 2 13 33-10-2-29 54-40-12zM2777 901l0 66-19-9-15-33-31-19-8 10-9-13 18-7-27-7 27-7 12 27 23-19zM2115 632l26-6-13-28 21-8 31-43-12-25 28-5 7-4 8 43 21 11-9 14 25 13 47 12 1-15 8 5 28 5-4-9 41-17 11 12-43 64-13-17 12-13-37-17 6 46-10-3-70 68-4 54-21 23-38-85-2-54-24 9-14-14 14-9zM1354 200l18 12-46 17-36-4 9-8-22-3 20-6-24-1zM1831 651l-108 0 1-99 82 4 1 1 6 17-6 18-17-19zM1223 24l75 9-74 6 77 0-16 13 107-7-80 15 11 8-25 15 31 8-39 3 25 5 3 10-25 1 27 8-75 12 50 2-42 2 43 10 4 12-51-11 12 5-30 7 62 4-91 17-21 20-51 9-34 59-58-28-11-15 12-2-14 0 15-5-17 5-5-12 13-4-21-3 20-8-22 7 11-7-13-6 29-1-28 0 31-17-38-15 35 3-21-8 11-5-35 1 8-13-35-29-89-4-25-10 44-5-60-7 64-10 15-9-26-3 60-16 143 2-8-10 38 0-43-3zM1584 316l-10 0-4-18 10-4-9 2 21-9zM313 306l-49-40-18 9-32-14 0-96 52 10 51-15-32 15 47-19 22 12 9-8 87 14 9 4-10 6 46-2 25 16-6-14 20-8-27 3 23-6 35 12 58-5 2 16 21-20-28-16 15-18 42 37 20-5 6 17 23-17-6-11 29 2 8 27-48 5-5 12-38-6 40 8-14 12-46-2 27 9-37 29 18 36 94 19 6 29 22 15 8-16-11-24 29-17-18-24 11-14-8-23 40-2 39 15-11 10 21 13-6 9 27-5 14-19 35 53 30 5-27 13 19-10 22 11 1 11-40 19-57 0-42 18 9 7-43 28-72 34 1-37-53-30-62-11-251 4-19-19-26-3 7-17-10 10-4-21-16 2zM511 100l24 1-3 9-59 7-17-3 30-6-60 0 24-12zM454 135l41-4 20 14-4-15 16-1 51 35-111 13-37-16 51-2-55-4 21-8-33-3zM407 120l39 6-47 20-48-4 19-19-8-5zM864 29l74 8-157 32 38 4-66 12 33 7-24 7-80-7 62-10-44-3 52-9-43-13 55 7-23-7 56-12-76 10 17-7-76-5zM586 122l27 1-12 9 16 11-55-9 23-2-12-6zM723 210l43 15-63 2 12-23zM607 96l-2 14-44-5zM660 48l62 19-69 9-14-6 26-4-49-7zM638 91l136 21-111 2-14-17-34-4zM648 119l26 4-44 18-4-17zM885 415l-19-24-15 23-35 2 84-43 10 9-21 4 52 27-41 18-5-10 24-8zM991 350l-12 19 29 3 5 28-10-13-15 10 9-8-41-1zM708 152l16-1-10-9 15-9-10-3 35-6 6 18 33-8 27 7-6 8 30-3-9 7 18-2-7 10 21-7-8 7 26 3-19 3 23 2-24 4 73 23-21 17-16-8 9-6-40 2 40 25-6 11-35-12 23 20-63-28-43 1 41-10-8-7 20-11-23-18-17 3 3-10-114-8 15-5-24-5 5-17 39-7-15 11 15 14zM887 862l13 6 19-15-13-22 18 7 19-16 14 39 25-6 17-4 16 1 11-19 16 30-25 27 16-6 11 18 21-21 25 11-1 15 43-3 42 24 5 28-37 49-19 94-71 34 0 32-30 37 7-22-19 38-3-17-35-19 34-31-7-16 3-16-33-19-2-20-2-40-17 0-3-25-40-19-4-23-38 13-10 1 1-16-24-1-7-19 10-24 26-9 1-61zM2797 996l29 72 62 71-2 56-28 62-32 16-13-13-32 5-30-43-11 11 8-27-19 24-13-24-28-11-121 36-26-8 6-26-23-56 10 1-2-45 63-23 46-57 33 12 9-28 19-3-7-10 42 8-10 30 46 28 15-68zM2814 1290l29 1-2 23-18 4z"/><path fill="#D08A3A" d="M1946 1001l8 33-30 93-18 8-17-33 6-50zM2140 444l-23 17-31-32-27 3-31-21-24 5 0 38-31-5-21-27 27-9-1-16-35 6-23-21 7-21 12 5 18-18 92 10-8-12 19-11-8-10 71-14 40 19 31-10 29 38 30-3 36 20-16 20-23-1-4 21-24 3 3 27-55-11zM855 1061l9-8 21 54-31 85 6 31-20 85 9 20-22 51 14 25 32 4-26 15-10-5 11-6-17 5 14-7-22 1 13-4-23-16 11 2-7-30 11 2-21-14 16-14 1 12 11-20 3-32-15-5 23-85z"/></g>`,
  'relic-hunt': `<rect width="320" height="150" fill="#D5EBE5"/><path fill="#C3DFD7" d="M0 0h22v118H0zM298 0h22v118h-22zM46 0h228v10H46z"/>
    <path fill="#F7F9F8" d="M0 118h320v32H0z"/><path fill="#C9D1CF" d="M0 118h320v3H0z"/>
    <g fill="#2C7A6B"><path d="M48 88h54v34H48zM218 88h54v34h-54z"/><path d="M128 78h64v44h-64z"/></g><g fill="#1F5E52"><path d="M44 83h62v6H44zM214 83h62v6h-62zM123 72h74v7h-74z"/></g>
    <g fill="#F2E7CF"><path d="M63 99h24v11H63zM233 99h24v11h-24zM146 92h28v14h-28z"/></g><path d="M67 103h16M67 106.500h10M237 103h16M237 106.500h10M151 97h18M151 101.500h12" stroke="#A37A2C" stroke-width="1.6"/>
    <path fill="#B4613A" d="M69 34h12v4l-2 3v5c8 4 12 10 12 17 0 9-7 14-9 20H68c-2-6-9-11-9-20 0-7 4-13 12-17v-5l-2-3z"/><path d="M71 44c-9-2-13 4-10 13M79 44c9-2 13 4 10 13" fill="none" stroke="#B4613A" stroke-width="3"/><path d="M60 59h30M60 68h30" stroke="#17232B" stroke-width="2.500"/><path d="M62 63.500l4-2 4 2 4-2 4 2 4-2 4 2" fill="none" stroke="#17232B" stroke-width="1.400"/>
    <circle cx="245" cy="64" r="19" fill="#D9AD57"/><circle cx="245" cy="64" r="14.500" fill="none" stroke="#A37A2C" stroke-width="1.600"/><path fill="#A37A2C" d="M240 74c1-3 1-4-1-6l-2-1 2-5c0-6 4-9 9-8 5 0 7 5 5 10-1 4-1 7 1 10z"/>
    <path d="M131 72V44a29 29 0 0 1 58 0v28z" fill="#F7F9F8" fill-opacity=".72" stroke="#5CA99A" stroke-width="2"/><path d="M139 58V44a21 21 0 0 1 8-16" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/><circle cx="160" cy="12" r="3.500" fill="#A37A2C"/>
    <path fill="#D9AD57" d="M160 28l15 19-15 21-15-21z"/><path fill="#F2D592" d="M160 28l6 19h-12z"/><path fill="#A37A2C" d="M160 68l6-21h9zM145 47h9l6 21z"/>`,
  coil: `<rect width="320" height="150" fill="#EEF2F0"/><path d="M20 0v150M40 0v150M60 0v150M80 0v150M100 0v150M120 0v150M140 0v150M160 0v150M180 0v150M200 0v150M220 0v150M240 0v150M260 0v150M280 0v150M300 0v150M0 15h320M0 35h320M0 55h320M0 75h320M0 95h320M0 115h320M0 135h320" stroke="#D9E1DD" fill="none"/>
    <path d="M30 125h80V45h-40V25h120v60h-40v40h90V65" fill="none" stroke="#256558" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M30 125h80V45h-40V25h120v60h-40v40h90V65" fill="none" stroke="#3F9A87" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M30 125h80V45h-40V25h120v60h-40v40h90V65" fill="none" stroke="#6DBBA9" stroke-width="3" stroke-dasharray="2 10" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M240 54v-7m0 0l-4-5m4 5l4-5" stroke="#B4432F" stroke-width="2" fill="none" stroke-linecap="round"/><rect x="229" y="52" width="22" height="25" rx="10" fill="#2F7D6D"/><g fill="#fff"><circle cx="235" cy="61" r="3.200"/><circle cx="245" cy="61" r="3.200"/></g><g fill="#17232B"><circle cx="235" cy="60" r="1.600"/><circle cx="245" cy="60" r="1.600"/></g>
    <circle cx="240" cy="25" r="7" fill="#2F7D6D"/><path d="M240 18c1-4 4-5 7-5 0 4-3 6-7 5z" fill="#6DBBA9"/>
    <circle cx="290" cy="105" r="8.500" fill="#E0A93B"/><circle cx="290" cy="105" r="4.500" fill="none" stroke="#A8741A" stroke-width="1.800"/>`,
  'ember-gates': `<rect width="320" height="150" fill="#5B3A78"/><path fill="#87476F" d="M0 52h320v98H0z"/><path fill="#C2605F" d="M0 84h320v66H0z"/>
    <circle cx="262" cy="30" r="15" fill="#FFE2C4"/><g fill="#fff"><circle cx="28" cy="20" r="1.500"/><circle cx="74" cy="34" r="1"/><circle cx="118" cy="14" r="1.500"/><circle cx="196" cy="38" r="1"/><circle cx="214" cy="12" r="1.500"/><circle cx="302" cy="52" r="1"/></g>
    <path fill="#4A2C66" d="M0 104l34-24 24 14 40-34 34 28 30-16 42 30 36-26 32 20 26-16 22 14v56H0z"/><path fill="#342050" d="M0 124l44-20 40 16 50-22 46 20 52-18 40 16 48-14v48H0z"/><path fill="#FF6A2B" d="M0 140h320v10H0z"/><path fill="#FFC95C" d="M0 139h320v2.500H0z"/>
    <g><path fill="#231638" d="M176 0h32v40h-32zM176 100h32v40h-32zM282 0h28v58h-28zM282 114h28v26h-28z"/><path fill="#3B2660" d="M171 34h42v10h-42zM171 96h42v10h-42zM277 52h38v9h-38zM277 110h38v9h-38z"/><path d="M192 6l-6 8 6 8 6-8zM186 27h12M192 113v18M186 118l6-5 6 5M296 10v30M290 18l6 6 6-6M290 128h12" fill="none" stroke="#7EF0FF" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/></g>
    <g transform="translate(104 70)"><path fill="#FF6A2B" d="M-62 14c14 6 24 0 34-8 10-8 22-10 32-6l10 1c6-10 16-12 25-7l9 6-3 5-12 1c-4 11-14 19-28 19-15 0-22-8-33-6-12 2-22 4-34-5z"/><path fill="#FFC95C" d="M-10 15c10 3 26 3 38-7-3 10-12 16-24 16-7 0-10-5-14-9z"/><path fill="#C2361B" d="M8 4C4-16-8-30-30-36c4 8 3 12 2 17-7-3-12-2-17 1 9 2 14 7 18 14 9-3 16 0 19 8z"/><path d="M8 4C0-12-12-26-30-36M2 0c-9-10-18-16-30-19" stroke="#8E2212" stroke-width="1.600" fill="none"/><path fill="#FFC95C" d="M22-6l-9-9 2 11z"/><path fill="#C2361B" d="M-62 14l-10-7 3 9-7 6z"/><circle cx="33" cy="-2" r="2" fill="#231638"/></g>`,
  'phoenix-run': `<rect width="320" height="150" fill="#FFE3B8"/><path fill="#FFC98C" d="M0 34h320v116H0z"/><path fill="#FFA868" d="M0 62h320v88H0z"/>
    <circle cx="204" cy="88" r="30" fill="#FFF3DC"/><path fill="#1F6570" d="M0 88h320v62H0z"/><path d="M182 93h44M188 99h32M178 106h52M192 113h26" stroke="#FFD9A0" stroke-width="2.500" stroke-linecap="round"/><path fill="#154A55" d="M0 116h320v34H0z"/><path d="M20 128h34M250 132h40M120 140h30M284 106h20M14 104h18" stroke="#3C8791" stroke-width="2" stroke-linecap="round"/>
    <path fill="#6E5A48" d="M0 88V60l14-10 12 14 12-4 18 28zM264 88l14-22 12 6 14-24 16 14v26z"/><path fill="#4F4034" d="M0 88V68l12 6 8 14zM300 88l6-24 14 8v16z"/>
    <g fill="none"><ellipse cx="204" cy="56" rx="9" ry="11" stroke="#D8860F" stroke-width="3"/><ellipse cx="230" cy="44" rx="16" ry="19" stroke="#D8860F" stroke-width="4.500"/><ellipse cx="230" cy="44" rx="16" ry="19" stroke="#FFE08A" stroke-width="1.500"/><ellipse cx="274" cy="42" rx="27" ry="31" stroke="#D8860F" stroke-width="7"/><ellipse cx="274" cy="42" rx="27" ry="31" stroke="#FFE08A" stroke-width="2.200"/></g>
    <g transform="translate(116 76) rotate(-10)"><path fill="#D8460E" d="M-2 0C-20-24-46-34-84-30c10 5 14 9 17 13-7 0-11 1-15 4 11 1 17 5 22 9-5 1-8 3-11 6 22 1 42 6 60 10z"/><path fill="#D8460E" d="M8 0c14-26 38-38 72-38-9 6-12 10-14 14 6-1 10 0 14 2-10 3-15 7-19 12 5 0 8 1 11 4-20 3-38 10-56 18z"/><path fill="#FF8C4A" d="M-2 2c-14-16-32-24-58-24 18 8 34 20 52 32zM8 2c12-18 28-28 50-32-14 11-28 24-44 38z"/><path fill="#FF7A3A" d="M3-14c8 4 11 12 8 22-2 8-5 12-8 16-4-4-7-9-8-16-2-10 1-18 8-22z"/><path fill="#FFC75A" d="M3 20c-4 10-14 18-26 24 6-10 12-18 18-28zM3 20c0 12 0 22-2 34 8-10 10-22 8-34zM5 20c6 10 14 16 24 20-6-10-12-18-18-26z"/><path fill="#FFC75A" d="M0-12l3-10 4 10z"/></g>`,
};
function cover(id) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 320 150', class: 'g-cover', 'aria-hidden': 'true', preserveAspectRatio: 'xMidYMid slice' })) s.setAttribute(k, v);
  s.innerHTML = COVERS[id]; // fixed drawings from this file, never user text
  return s;
}

const boards = {};      // id -> element that holds the scores
let el, icon, loadedAt = 0, timer = null;

const playLink = (g, quiet) => el('a', { class: 'btn' + (quiet ? ' quiet' : ''), href: HOME + g.id + '/', target: '_blank', rel: 'noopener', 'aria-label': `Play ${g.name}, opens in a new tab` }, 'Play', icon('external-link', 18));

async function loadBoard(g) {
  const box = boards[g.id];
  if (!box.dataset.ok) box.replaceChildren(el('p', { class: 'muted small' }, 'Fetching scores…'));
  try {
    const rows = await g.load();
    box.dataset.ok = '1';
    if (!rows.length) { box.replaceChildren(el('p', { class: 'muted small' }, g.none)); return; }
    let rank = 0;
    box.replaceChildren(el('ol', { class: 'g-scores' }, rows.map((r, i) => {
      if (!i || r.score !== rows[i - 1].score) rank = i + 1;
      return el('li', {}, el('span', { class: 'g-rank num' }, String(rank)), el('span', { class: 'grow' }, String(r.name ?? 'No name')), el('b', { class: 'num' }, String(r.score)));
    })));
  } catch {
    if (box.dataset.ok) return; // keep the scores we already have
    box.replaceChildren(el('p', { class: 'muted small' }, 'Scores can\'t be reached right now.'), el('button', { class: 'g-retry', onclick: () => loadBoard(g) }, icon('refresh-cw', 16), 'Try again'));
  }
}
function loadAll() { loadedAt = Date.now(); GAMES.forEach(loadBoard); } // separately, so a slow one never holds up the rest

function gameCard(g) {
  boards[g.id] = el('div', { class: 'g-board-body' });
  return el('article', { class: 'g-card', 'data-game': g.id }, cover(g.id), el('div', { class: 'g-body' },
    el('h3', {}, g.name), el('p', {}, g.text),
    el('ul', { class: 'g-facts' }, g.facts.map((f) => el('li', {}, f))),
    el('div', { class: 'g-board' }, el('div', { class: 'g-board-head' }, el('h4', {}, g.board), el('span', { class: 'muted small' }, g.unit)), boards[g.id]),
    playLink(g)));
}

function picker() {
  let way = WAYS.find((w) => w.id === local.get('games.way')) || WAYS[0], last = null;
  const list = el('ul', { class: 'rows g-options' }), intro = el('p', { class: 'muted' }), result = el('div', { class: 'g-result', role: 'status' });
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'How do you want to play?' }, WAYS.map((w) => el('button', { type: 'button', 'data-way': w.id, onclick: () => { way = w; local.set('games.way', w.id); draw(); } }, w.name)));
  const go = el('button', { class: 'btn wide', type: 'button', onclick: pick }, 'Pick one for us');
  function draw() {
    clearTimeout(timer); go.disabled = false; last = null; result.replaceChildren();
    seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.way === way.id)));
    intro.textContent = way.intro;
    list.replaceChildren(...Object.entries(way.games).map(([id, why]) => el('li', { 'data-id': id }, cover(id), el('div', { class: 'grow' }, el('b', {}, byId(id).name), el('p', { class: 'muted small' }, why)))));
  }
  const mark = (id) => list.querySelectorAll('li').forEach((li) => li.classList.toggle('on', li.dataset.id === id));
  function pick() {
    const ids = Object.keys(way.games), pool = ids.filter((id) => id !== last);
    const won = pool[Math.floor(Math.random() * pool.length)];
    const done = () => { last = won; go.disabled = false; go.textContent = 'Pick again'; mark(won); result.replaceChildren(el('p', {}, 'Tonight you play ', el('b', {}, byId(won).name), '.'), playLink(byId(won))); };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return done();
    go.disabled = true; result.replaceChildren();
    let n = 0; const steps = ids.length * 3 + ids.indexOf(won);
    (function hop() { if (n >= steps) return done(); mark(ids[n % ids.length]); n += 1; timer = setTimeout(hop, 70 + n * 9); })();
  }
  draw();
  return el('section', { class: 'block g-picker' }, el('h2', {}, 'What shall we play?'), seg, intro, list, go, result);
}

export default {
  mount(root, core) {
    ({ el, icon } = core);
    root.append(
      el('header', { class: 'g-head' },
        el('nav', { class: 'g-back', 'aria-label': 'Back' }, el('a', { href: '#today' }, icon('chevron-left', 18), 'Today'), el('a', { href: '#cabin' }, icon('chevron-left', 18), 'Cabin')),
        el('h1', {}, 'Games'), el('p', { class: 'muted' }, 'Seven games made by Isak, for the evenings at the cabin. They open in a new tab and need internet.')),
      picker(),
      el('section', { class: 'block' }, el('h2', {}, 'All games'), el('p', { class: 'muted' }, 'The scores come from everyone who has played online, not only our group.'), el('div', { class: 'g-grid' }, GAMES.map(gameCard))),
    );
  },
  show() { if (Date.now() - loadedAt > 120000) loadAll(); },
};
