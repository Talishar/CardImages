const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { createFolderIfNotExists } = require('./utils/fsHelper');

/*
    Rebuilds every hero crop straight from the LSS "large" card image (546x763)
    instead of the 450x628 resized copy, so the hero banners keep as much detail as possible.

    node scripts/regenerateHeroCrops.js                 all heroes
    node scripts/regenerateHeroCrops.js arakni_huntsman  only the listed hero IDs

    Output goes to media/missing/crops, which uploadImages.js uploads.
*/

const GENERATED_DIR = path.join(__dirname, '..', '..', 'Talishar', 'GeneratedCode', 'GeneratedFunctions');
const OUTPUT_DIR = path.join(__dirname, '..', 'media', 'missing', 'crops');
const LSS_LARGE_URL = 'https://legendstory-production-s3-public.s3.amazonaws.com/media/cards/large/';
const SOURCE_WIDTH = 546;
const HERO_CROP = { left: 62, top: 114, width: 422, height: 314 };
const CONCURRENCY = 6;

const readMatchEntries = (fileName) => {
    const source = fs.readFileSync(path.join(GENERATED_DIR, fileName), 'utf-8');
    return [...source.matchAll(/^"([^"]+)" => "([^"]*)",$/gm)].map(([, key, value]) => [key, value]);
};

const loadHeroes = () => {
    const setIDs = new Map(readMatchEntries('GeneratedSetID.php'));
    return readMatchEntries('GeneratedCardType.php')
        .filter(([, type]) => type === 'C')
        .map(([cardID]) => ({ cardID, setID: setIDs.get(cardID) }));
};

const downloadCard = async (setID) => {
    for (const suffix of ['', '-RF', '-CF']) {
        const response = await fetch(`${LSS_LARGE_URL}${setID}${suffix}.webp`);
        if (response.ok) return Buffer.from(await response.arrayBuffer());
    }
    throw new Error(`no LSS image for ${setID}`);
};

const buildCrop = async (cardImage) => {
    const { width } = await sharp(cardImage).metadata();
    const scale = width / SOURCE_WIDTH;
    const region = Object.fromEntries(Object.entries(HERO_CROP).map(([key, value]) => [key, Math.round(value * scale)]));
    return sharp(cardImage).extract(region).webp({ quality: 92, smartSubsample: true }).toBuffer();
};

const processHero = async ({ cardID, setID }) => {
    if (!setID) throw new Error('no set ID');
    const crop = await buildCrop(await downloadCard(setID));
    for (const name of new Set([cardID, setID])) {
        fs.writeFileSync(path.join(OUTPUT_DIR, `${name}_cropped.webp`), crop);
    }
};

async function main() {
    const only = new Set(process.argv.slice(2));
    const heroes = loadHeroes().filter(({ cardID }) => only.size === 0 || only.has(cardID));
    createFolderIfNotExists(OUTPUT_DIR);

    const failures = [];
    let next = 0;
    const worker = async () => {
        while (next < heroes.length) {
            const hero = heroes[next++];
            try {
                await processHero(hero);
                console.log(`✅ ${hero.cardID} (${hero.setID})`);
            } catch (error) {
                failures.push(`${hero.cardID} (${hero.setID ?? '?'}): ${error.message}`);
            }
        }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    console.log(`\n${heroes.length - failures.length}/${heroes.length} hero crops written to ${OUTPUT_DIR}`);
    if (failures.length) console.log(`❌ Failed:\n${failures.join('\n')}`);
}

main();
