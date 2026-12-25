'use strict';

const { seedDemo, getShopBySlug } = require('./db');

(async () => {
  const demo = await seedDemo();
  const pilot = await getShopBySlug('holy-smash');
  console.log('');
  console.log(`Demo shop:  /s/${demo.slug} · /staff/${demo.slug} · PIN 1234`);
  if (pilot) {
    console.log(`Pilot shop: /s/${pilot.slug} · /staff/${pilot.slug} · PIN 1234 (change from /admin before the dry run)`);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
