import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  aemetAttribution, anmAttribution, ATTRIBUTION_ORDER, blitzortungAttribution, chmiAttribution, dhmzAttribution,
  dmiAttribution, dwdAttribution, fmiAttribution, geosphereAttribution, hungaroMetAttribution,
  icelandicMetAttribution, imgwAttribution, imprintAttribution, kaurAttribution, knmiAttribution, lhmtAttribution,
  maltaMetAttribution, metEireannAttribution, meteoSwissAttribution, metNorwayAttribution, noaaAttribution,
  orderAttributions, osmAttribution, protomapsAttribution, rmiVmmAttribution, satelliteAttribution, shmuAttribution,
  smhiAttribution,
} from "../../src/layers/attributions.ts";

/**
 * The corner's credits read base map, data, imprint, whatever order the
 * layers that carry them were added to the map in.
 */

test("credits come in a fixed order, the imprint last", () => {
  // As OpenLayers collected them on a radar map: lightning first, being built first.
  const collected = [
    blitzortungAttribution, imprintAttribution, osmAttribution, protomapsAttribution, shmuAttribution,
    chmiAttribution, imgwAttribution, rmiVmmAttribution, meteoSwissAttribution, dwdAttribution,
  ];
  assert.deepEqual(orderAttributions(collected), [
    osmAttribution, protomapsAttribution, dwdAttribution, meteoSwissAttribution,
    chmiAttribution, imgwAttribution, rmiVmmAttribution, shmuAttribution, blitzortungAttribution, imprintAttribution,
  ]);
});

test("a credit the order does not know stays among the data, before the imprint", () => {
  const other = "© Somebody";
  assert.deepEqual(
    orderAttributions([imprintAttribution, other, osmAttribution]),
    [osmAttribution, other, imprintAttribution],
  );
});

/**
 * The corner names a source; imprint.html#data says what its licence asks
 * for. A credit added to the map without a line in the imprint is half done.
 */
test("the imprint's data section covers every credit on the map", () => {
  const imprint = readFileSync(new URL("../../imprint.html", import.meta.url), "utf8");
  const data = imprint.slice(imprint.indexOf("id=\"data\""), imprint.indexOf("id=\"software\""));
  assert.ok(data.length > 0, "imprint.html has no #data section before #software");
  for (const credit of ATTRIBUTION_ORDER) {
    if (credit === imprintAttribution) continue;
    // Every source a credit links, as Belgium's names two operators.
    const hrefs = [...credit.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
    if (hrefs.length) {
      for (const href of hrefs) assert.ok(data.includes(`href="${href}"`), `imprint.html#data does not link ${href}`);
    } else {
      const name = credit.replace(/^©\s*/, "").toLowerCase();
      assert.ok(data.toLowerCase().includes(name), `imprint.html#data does not mention "${name}"`);
    }
  }
});

/**
 * Every radar entry in the imprint links the licence its data is shown
 * under, Belgium's two owners each in their own entry.
 */
test("every radar entry in the imprint links its licence", () => {
  const imprint = readFileSync(new URL("../../imprint.html", import.meta.url), "utf8");
  const radar = imprint.slice(imprint.indexOf("<h3>Radar</h3>"), imprint.indexOf("</ul>", imprint.indexOf("<h3>Radar</h3>")));
  const entries = radar.split("<li>").slice(1);
  assert.ok(entries.length > 0, "imprint.html has no radar list under <h3>Radar</h3>");
  const licences = [
    "https://creativecommons.org/licenses/by/4.0/",
    "https://www.etalab.gouv.fr/licence-ouverte-open-licence/",
    // NOAA's statement that its data is public domain, and what that asks of whoever shows it.
    "https://www.weather.gov/disclaimer",
  ];
  for (const entry of entries) {
    const hrefs = [...entry.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
    assert.ok(
      hrefs.some((href) => licences.some((licence) => href === licence)),
      `no licence linked in: ${entry.replace(/\s+/g, " ").trim()}`,
    );
  }
});

test("the networks of the second wave are credited in the coverage document's order, after SHMÚ", () => {
  // As OpenLayers might collect them over the Baltic and Scandinavia.
  const collected = [
    metNorwayAttribution, imprintAttribution, smhiAttribution, fmiAttribution, osmAttribution, kaurAttribution,
    lhmtAttribution, dmiAttribution, knmiAttribution, metEireannAttribution, dhmzAttribution, shmuAttribution,
  ];
  assert.deepEqual(orderAttributions(collected), [
    osmAttribution, shmuAttribution, lhmtAttribution, kaurAttribution, metEireannAttribution, dhmzAttribution,
    dmiAttribution, knmiAttribution, fmiAttribution, smhiAttribution, metNorwayAttribution, imprintAttribution,
  ]);
});

/**
 * Where a provider's own terms and EUMETNET's metadata name different
 * licences, the imprint credits under both: Lithuania (CC BY 4.0 and
 * CC BY-SA 4.0), Croatia (CC BY 4.0 and the Croatian Open Licence) and
 * Norway (NLOD 2.0 and CC BY 4.0).
 */
test("a radar under two licences is credited under both", () => {
  const imprint = readFileSync(new URL("../../imprint.html", import.meta.url), "utf8");
  const radar = imprint.slice(imprint.indexOf("<h3>Radar</h3>"), imprint.indexOf("</ul>", imprint.indexOf("<h3>Radar</h3>")));
  const entry = (country: string) => radar.split("<li>").find((li) => li.trim().startsWith(country)) ?? "";
  const cc = "https://creativecommons.org/licenses/by/4.0/";
  for (const [country, other] of [
    ["Lithuania", "https://creativecommons.org/licenses/by-sa/4.0/"],
    ["Croatia", "https://data.gov.hr/otvorena-dozvola"],
    ["Norway", "https://data.norge.no/nlod/en/2.0"],
  ]) {
    assert.ok(entry(country).includes(`href="${cc}"`), `${country} does not link CC BY 4.0`);
    assert.ok(entry(country).includes(`href="${other}"`), `${country} does not link ${other}`);
  }
});

test("Ireland's entry makes Met Éireann's five statements", () => {
  const imprint = readFileSync(new URL("../../imprint.html", import.meta.url), "utf8");
  const radar = imprint.slice(imprint.indexOf("<h3>Radar</h3>"), imprint.indexOf("</ul>", imprint.indexOf("<h3>Radar</h3>")));
  const ireland = (radar.split("<li>").find((li) => li.trim().startsWith("Ireland")) ?? "").replace(/\s+/g, " ");
  assert.match(ireland, /Copyright Met &Eacute;ireann/);
  assert.match(ireland, /Source: <a href="https:\/\/www\.met\.ie\/">www\.met\.ie<\/a>/);
  assert.match(ireland, /Creative Commons Attribution 4\.0 International licence/);
  assert.match(ireland, /has been modified/);
  assert.match(ireland, /does not accept any liability whatsoever/);
});

/** A country's entry in the imprint's radar list, on one line. */
function radarEntry(country: string): string {
  const imprint = readFileSync(new URL("../../imprint.html", import.meta.url), "utf8");
  const radar = imprint.slice(imprint.indexOf("<h3>Radar</h3>"), imprint.indexOf("</ul>", imprint.indexOf("<h3>Radar</h3>")));
  return (radar.split("<li>").find((li) => li.trim().startsWith(country)) ?? "").replace(/\s+/g, " ");
}

test("Hungary's entry cites HungaroMet's database as it asks, and says it is changed", () => {
  const hungary = radarEntry("Hungary");
  assert.match(hungary, /Database: Meteorological Database, HungaroMet Nonprofit Zrt\., with own elements added/);
  assert.match(hungary, /Modified/);
});

test("Iceland's entry says when the data was downloaded, as its terms ask", () => {
  const iceland = radarEntry("Iceland");
  assert.match(iceland, /Icelandic Meteorological Office/);
  assert.match(iceland, /downloaded continuously, at the time each frame on the map shows/);
  assert.match(iceland, /Modified/);
});

test("Malta's entry names the Malta MET Office and its airport, and says the data is changed", () => {
  const malta = radarEntry("Malta");
  assert.match(malta, /Malta MET Office<\/a>, Malta International Airport/);
  assert.match(malta, /Modified/);
});

test("Austria's entry names the weather service and the radar's maker, and links the data set", () => {
  const austria = radarEntry("Austria");
  assert.match(austria, /GeoSphere Austria<\/a> and <a href="https:\/\/www\.meteopress\.com\/">Meteopress<\/a>/);
  assert.match(austria, /href="https:\/\/doi\.org\/10\.60669\/3p7s-wg05"/);
  assert.match(austria, /CC BY 4\.0/);
  assert.match(austria, /Modified/);
});

test("Romania's entry names ANM and both ways its data comes, and says it is changed", () => {
  const romania = radarEntry("Romania");
  assert.match(romania, /ANM \(Administra&#539;ia Na&#539;ional&#259; de Meteorologie\)/);
  assert.match(romania, /through EUMETNET's Open Radar Data and ANM's own open data/);
  assert.match(romania, /CC BY 4\.0/);
  assert.match(romania, /Modified/);
});

test("Spain's entry names AEMET and its terms, and says it is changed and not endorsed", () => {
  const spain = radarEntry("Spain");
  assert.match(spain, /AEMET \(Agencia Estatal de Meteorolog&iacute;a\)/);
  assert.match(spain, /href="https:\/\/www\.aemet\.es\/es\/nota_legal"/);
  assert.match(spain, /CC BY 4\.0/);
  assert.match(spain, /Modified/);
  assert.match(spain, /does not endorse/);
});

test("Hungary, Iceland, Malta, Austria, Romania and Spain are credited after MET Norway and before NOAA", () => {
  const inOrder = [
    metNorwayAttribution, hungaroMetAttribution, icelandicMetAttribution, maltaMetAttribution, geosphereAttribution,
    anmAttribution, aemetAttribution, noaaAttribution,
  ];
  assert.deepEqual(orderAttributions(inOrder.toReversed()), inOrder);
});

/**
 * The satellite's cloud cover comes with its credit, in its licence's words,
 * which the corner shows as they are, as text; the imprint names who made it
 * and links the licence.
 */
test("the satellite's credit is shown as its words say, and the imprint links its licence", () => {
  const credit = "Contains modified EUMETSAT Meteosat data 2026, processed by KNMI (MTG-CPP), CC BY 4.0";
  assert.equal(satelliteAttribution(credit), credit);
  assert.equal(satelliteAttribution("<b>A&B</b>"), "&lt;b&gt;A&amp;B&lt;/b&gt;");
  const imprint = readFileSync(new URL("../../imprint.html", import.meta.url), "utf8");
  const data = imprint.slice(imprint.indexOf("id=\"data\""), imprint.indexOf("id=\"software\""));
  const satellite = (data.split("<li>").find((li) => li.trim().startsWith("Satellite clouds")) ?? "").replace(/\s+/g, " ");
  for (const href of ["https://www.eumetsat.int/", "https://dataplatform.knmi.nl/", "https://creativecommons.org/licenses/by/4.0/"]) {
    assert.ok(satellite.includes(`href="${href}"`), `imprint.html's satellite entry does not link ${href}`);
  }
  assert.match(satellite, /contains modified/);
});
