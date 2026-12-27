import assert from "node:assert/strict";
import test from "node:test";
import { collectEpg } from "../src/collectors/epg.js";
import { enrichGenres } from "../src/lib/genres.js";
import { buildSections } from "../src/sections.js";

test("Ketnet airings only appear under Kinderen when there is genre evidence", async () => {
  const listings = [
    ["Ketnet.be", "Altijd welkom", "Dramaserie"],
    ["VRT1.be", "Altijd welkom", "Dramaserie"],
    ["Ketnet.be", "Altijd welkom (open audiodescriptie)", "Kids"],
    ["Ketnet.be", "Week week (open audiodescriptie)", "Kids"],
    ["Ketnet.be", "Week week", "Kids"],
  ];
  const xml = `<tv>${listings.map(([channel, title, category]) => `
    <programme channel="${channel}" start="20261227195500 +0100" stop="20261227203000 +0100">
      <title>${title}</title><category>${category}</category>
    </programme>`).join("")}</tv>`;
  const { items } = await collectEpg(`data:application/xml,${encodeURIComponent(xml)}`, [
    { id: "Ketnet.be", name: "Ketnet" },
    { id: "VRT1.be", name: "VRT 1" },
  ]);
  const titles = await enrichGenres(items);
  assert.deepEqual(titles.map(({ genres }) => genres), [
    ["drama"], ["drama"], [], ["kinderen"], ["kinderen"],
  ]);

  const [kids, ketnet] = buildSections({ titles }, [{ id: "kinderen" }, { id: "ketnet" }]);
  assert.deepEqual(kids.items.map(({ title }) => title), ["Week week (open audiodescriptie)", "Week week"]);
  assert.deepEqual(ketnet.items.map(({ title }) => title), [
    "Altijd welkom", "Altijd welkom (open audiodescriptie)", "Week week (open audiodescriptie)", "Week week",
  ]);
});
