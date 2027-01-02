// Sets each story's title, search title, search description and, for four of
// them, a new address. The plan is in docs/drafts/titles-and-seo.md.
//
//   node scripts/content/apply-titles.mjs           shows what would change
//   node scripts/content/apply-titles.mjs --write   makes the changes
//
// Safe to run again: a story already matching is left alone. A changed address
// needs its redirect in astro.config.mjs.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { EmDashClient } from 'emdash/client';
import { apiPath } from '../../node_modules/emdash/dist/utils/api-path.mjs';

const URL_ = 'https://callum.co.uk';
const write = process.argv.includes('--write');

// [current slug, title, search title, search description, new slug?]
const STORIES = [
  ['100-countries', '100 countries: thirteen years out of a suitcase', '100 countries visited: 13 years as a digital nomad', 'What thirteen years of living out of one carry-on bag across 100 countries taught me, and why I am starting to want a home base.'],
  ['chernobyl', 'A day in the exclusion zone: Chernobyl and Pripyat', 'Visiting Chernobyl and Pripyat on a small day tour', 'A day in the Chernobyl exclusion zone with five other people: overgrown villages, Reactor 4, the empty town of Pripyat and Hospital 126.'],
  ['christmas-in-sri-lanka', 'Christmas in Sri Lanka: Colombo to Ella by train', 'Sri Lanka by train: Colombo, Kandy, Ella and Tangalle', "I swapped Oman for Sri Lanka at the last minute: Colombo's markets, the packed Kandy to Ella train, the hills of Ella and the south coast."],
  ['death-railway-thailand', 'A day on the Death Railway from Bangkok', 'The Death Railway day trip by train from Bangkok', 'The weekend tourist train from Bangkok along the Death Railway to Kanchanaburi, the River Kwai bridge and Nam Tok: times, seats and cost.'],
  ['jiuquan-great-wall-zhangye-landform', 'Where the Great Wall ends: Jiayuguan and the striped mountains of Zhangye', 'Where the Great Wall ends: Jiayuguan and Zhangye Danxia', 'The mud wall and fire tower where the Great Wall ends in the Gansu desert, then sunrise over the striped mountains of Zhangye Danxia.', 'great-wall-jiayuguan-zhangye-danxia'],
  ['myanmar-street-photography', 'Street photography from Yangon', 'Yangon street photography: four days in Myanmar', 'Photos from four days walking the streets of Yangon, Myanmar, with a stop at the Shwedagon Pagoda.', 'yangon-street-photography'],
  ['north-korea', 'I went to North Korea for four days', 'Four days in North Korea by train from China', 'A Chinese group tour of North Korea: the train from Dandong to Pyongyang, the DMZ from the northern side and the Pyongyang metro.'],
  ['pages-from-damascus', 'Pages From Damascus', 'Visiting Damascus overland from Beirut', 'Crossing from Lebanon into Syria by shared taxi, then the old city of Damascus: souqs, the Umayyad Mosque, pubs and checkpoints.'],
  ['photos-from-malta', 'A long weekend in Valletta and Mdina', 'Valletta and Mdina: a long weekend in Malta', 'Photos from a low-season long weekend in Malta: the long straight streets of Valletta and the walled medieval city of Mdina.', 'malta-valletta-mdina'],
  ['rapa-nui-easter-island', 'Rapa Nui: moai, caves and craters on Easter Island', 'Easter Island (Rapa Nui): moai, caves and Rano Raraku', 'Exploring Rapa Nui: the fifteen moai of Ahu Tongariki, lava caves, the crater of Rano Kau and the quarry where the moai were carved.'],
  ['spring-japan-osaka-kyoto-nara', 'Cherry blossom season in Osaka, Kyoto and Nara', 'Cherry blossom in Osaka, Kyoto and Nara', 'Sakura season in Kansai: a few days in Osaka, a birthday in a Kyoto tatami room and the deer and giant temple of Nara.'],
  ['trans-siberian', 'Beijing to Moscow by train: 7,600km through Mongolia and Siberia', 'Beijing to Moscow by train via Mongolia', '7,600km overland: Hohhot to Ulaanbaatar, a week on the Mongolian steppe, then the Trans-Siberian to Moscow on a seven-day transit visa.'],
  ['vientiane-laos', 'A slow week in Vientiane, Laos', 'A week in Vientiane, Laos: temples, Patuxay and food', 'A slow week in the Lao capital: Wat Mixai, the Patuxay monument, baguette sandwiches and laab by the Mekong.'],
  ['visiting-a-tibetan-monastery', 'Rongwo Monastery: a day trip into Tibetan Qinghai', 'Rongwo Monastery, Tongren: a day trip from Xining', 'By bus from Xining to Tongren in Qinghai for a day at Rongwo Monastery: prayer wheels, chanting monks and lunch with the locals.', 'rongwo-monastery-tongren'],
];

const saved = JSON.parse(
  readFileSync(`${homedir()}/.config/emdash/auth.json`, 'utf8'),
)[URL_];
if (!saved) throw new Error(`Not signed in: npx emdash login --url ${URL_}`);
const client = new EmDashClient({
  baseUrl: URL_,
  token: saved.accessToken,
  refreshToken: saved.refreshToken,
});

let changed = 0;
for (const [slug, title, searchTitle, searchDescription, newSlug] of STORIES) {
  let item;
  try {
    item = await client.get('posts', slug);
  } catch {
    if (!newSlug) throw new Error(`No story at ${slug}`);
    item = await client.get('posts', newSlug); // already moved
  }
  const wantSlug = newSlug ?? slug;
  const same =
    item.data.title === title &&
    item.slug === wantSlug &&
    item.seo?.title === searchTitle &&
    item.seo?.description === searchDescription;
  if (same) continue;
  changed++;
  console.log(`${item.slug}${item.slug === wantSlug ? '' : ` -> ${wantSlug}`}: ${title}`);
  if (!write) continue;
  await client.request('PUT', apiPath`/content/posts/${item.id}`, {
    data: { title },
    slug: wantSlug,
    seo: { title: searchTitle, description: searchDescription },
    _rev: item._rev,
  });
  // The update is saved as a draft; publishing makes it live.
  await client.publish('posts', item.id);
}
console.log(`\n${STORIES.length} stories, ${changed} ${write ? 'changed' : 'to change'}.`);
