# Titles, search listings and addresses

A proposal for review. Nothing here is on the site yet.

## How it works today

- The story title is also the browser and Google title, with "| callum.co.uk" on the end.
- The excerpt is also the description Google and link previews show.
- EmDash has separate "SEO title" and "SEO description" boxes on every story, but the site ignores them. They are empty on all 14 stories.
- Redirects live in one list in `astro.config.mjs`. The four old North Korea addresses are the only ones in it.

## What I'd change

1. **Titles** that say where you went and what happened, in place of "Photos from X".
2. **Search title and description** per story, so the Google listing can be written for someone searching while the story title stays yours. That needs one small code change so the site reads the two SEO boxes and falls back to the title and excerpt when they are empty.
3. **Addresses** only where the current one is wrong or says nothing. Changing an address costs a little in search even with a redirect, so six stories change and eight stay. Every old address gets a 301 redirect.

Descriptions are kept under 155 characters so Google does not cut them off.

## The proposal

### Changing title and address

| Now | Proposed title | Proposed address | Redirect from |
|---|---|---|---|
| Photos from Malta | A long weekend in Valletta and Mdina | `/article/malta-valletta-mdina` | `/article/photos-from-malta` |
| Myanmar Street Photography | Four days on the streets of Yangon | `/article/yangon-street-photography` | `/article/myanmar-street-photography` |
| Visiting a Tibetan Monastery | Rongwo Monastery: a day trip into Tibetan Qinghai | `/article/rongwo-monastery-tongren` | `/article/visiting-a-tibetan-monastery` |
| China's Great Wall in the Desert and the Striped Mountains | Where the Great Wall ends: Jiayuguan and the striped mountains of Zhangye | `/article/great-wall-jiayuguan-zhangye-danxia` | `/article/jiuquan-great-wall-zhangye-landform` |
| Photos from Vientiane, Laos | A slow week in Vientiane, Laos | `/article/vientiane-laos` (stays) | none |
| Spring in Japan: Osaka, Kyoto, Nara | Cherry blossom season in Osaka, Kyoto and Nara | `/article/spring-japan-osaka-kyoto-nara` (stays) | none |

Why these four addresses: "photos-from-malta" and "visiting-a-tibetan-monastery" name no place anyone searches for; "myanmar-street-photography" hides that the story is only about Yangon; and "jiuquan-great-wall-zhangye-landform" names Jiuquan, where you slept, and not Jiayuguan, where the wall is.

### Changing title only

| Now | Proposed title |
|---|---|
| 100 Countries! | 100 countries: thirteen years out of a suitcase |
| Christmas in Sri Lanka | Christmas in Sri Lanka: Colombo to Ella by train |
| The Death Railway in Kanchanaburi, Thailand | A day on the Death Railway from Bangkok |
| The Trans-Siberian: A 7600km Journey from Beijing to Europe | Beijing to Moscow by train: 7,600km through Mongolia and Siberia |
| Exploring Rapa Nui AKA Easter Island | Rapa Nui: moai, caves and craters on Easter Island |

### Staying as they are

| Title | Why |
|---|---|
| A day in the exclusion zone: Chernobyl and Pripyat | Already says what it is |
| Four days in North Korea | Already says what it is |
| Pages From Damascus | Your most recent title, and a good one |

## Search listings

The search title is what shows as the blue link in Google. "| callum.co.uk" is added automatically, so it is not counted here.

| Story | Search title | Search description |
|---|---|---|
| 100 countries | 100 countries visited: 13 years as a digital nomad | What thirteen years of living out of one carry-on bag across 100 countries taught me, and why I am starting to want a home base. |
| Chernobyl | Visiting Chernobyl and Pripyat on a small day tour | A day in the Chernobyl exclusion zone with five other people: overgrown villages, Reactor 4, the empty town of Pripyat and Hospital 126. |
| Sri Lanka | Sri Lanka by train: Colombo, Kandy, Ella and Tangalle | I swapped Oman for Sri Lanka at the last minute: Colombo's markets, the packed Kandy to Ella train, the hills of Ella and the south coast. |
| Death Railway | The Death Railway day trip by train from Bangkok | The weekend tourist train from Bangkok along the Death Railway to Kanchanaburi, the River Kwai bridge and Nam Tok: times, seats and cost. |
| Great Wall | Where the Great Wall ends: Jiayuguan and Zhangye Danxia | The mud wall and fire tower where the Great Wall ends in the Gansu desert, then sunrise over the striped mountains of Zhangye Danxia. |
| Yangon | Yangon street photography: four days in Myanmar | Photos from four days walking the streets of Yangon, Myanmar, with a stop at the Shwedagon Pagoda. |
| North Korea | Four days in North Korea by train from China | A Chinese group tour of North Korea: the train from Dandong to Pyongyang, the DMZ from the northern side and the Pyongyang metro. |
| Damascus | Visiting Damascus overland from Beirut | Crossing from Lebanon into Syria by shared taxi, then a week in the old city of Damascus: souqs, the Umayyad Mosque, pubs and checkpoints. |
| Malta | Valletta and Mdina: a long weekend in Malta | Photos from a low-season long weekend in Malta: the long straight streets of Valletta and the walled medieval city of Mdina. |
| Rapa Nui | Easter Island (Rapa Nui): moai, caves and Rano Raraku | Exploring Rapa Nui: sunrise at Ahu Tongariki, lava caves, the crater of Rano Kau and the quarry where the moai were carved. |
| Japan | Cherry blossom in Osaka, Kyoto and Nara | Sakura season in Kansai: a few days in Osaka, a birthday in a Kyoto tatami room and the deer and giant temple of Nara. |
| Trans-Siberian | Beijing to Moscow by train via Mongolia | 7,600km overland: Hohhot to Ulaanbaatar, a week on the Mongolian steppe, then the Trans-Siberian to Moscow on a seven-day transit visa. |
| Vientiane | A week in Vientiane, Laos: temples, Patuxay and food | A slow week in the Lao capital: Wat Mixai, the Patuxay monument, baguette sandwiches and laab by the Mekong. |
| Rongwo Monastery | Rongwo Monastery, Tongren: a day trip from Xining | By bus from Xining to Tongren in Qinghai for a day at Rongwo Monastery: prayer wheels, chanting monks and lunch with the locals. |

## Please check

- **Damascus:** "a week in the old city" is my guess at how long you stayed. The story says "a few days" was the plan.
- **Rapa Nui:** "sunrise at Ahu Tongariki" assumes you saw it at sunrise; the story has photos in daylight and from the hillside.
- **Death Railway:** the description promises "times, seats and cost", which is all the story has today. It should change once the story has more in it.
- **100 countries:** uses thirteen years. See the 13 or 15 question in the rewrite draft.
- **Vientiane:** the description assumes the new draft goes ahead.

## What applying this involves

1. Code: the story page reads the SEO title and description when they are set. One file.
2. Content: new titles and the SEO boxes filled in on 14 stories; four stories get new addresses.
3. Redirects: four lines added to the list in `astro.config.mjs`.
4. Links inside stories and photo pages that point at the four old addresses are updated at build, as they come from the story itself.
5. One push and one build, then I check each old address redirects and each new one loads.
